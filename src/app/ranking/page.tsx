'use client'
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { marcarEmpates } from '@/lib/empates';
import { totalGolesEfectivo } from '@/lib/proyeccion';
import { useCeremoniaSorteo } from '@/hooks/useCeremoniaSorteo';
import {
  prepararCaminoFinal,
  ticketsEliminadosCamino,
} from '@/lib/caminoFinal';

export default function RankingPublico() {
  const [cargando, setCargando] = useState(true);
  const [quinielasDisponibles, setQuinielasDisponibles] = useState<any[]>([]);
  const [tabActivaId, setTabActivaId] = useState<string | null>(null);
  const [ranking, setRanking] = useState<any[]>([]);
  
  // Estados para búsqueda y paginación
  const [busqueda, setBusqueda] = useState('');
  const [limiteVisible, setLimiteVisible] = useState(20);
  
  // Estado para el modal de instrucciones
  const [mostrarModalInfo, setMostrarModalInfo] = useState(false);
  
  // Progreso dividido en 3 estados
  const [progresoTorneo, setProgresoTorneo] = useState<{finalizados: number, enJuego: number, porJugar: number, totales: number} | null>(null);

  // WhatsApp precargado para el CTA
  const NUMERO_WHATSAPP = "523118776263";
  const MENSAJE_WA = encodeURIComponent("¡Hola Gonzalo! Vi el ranking de Club Pronosticos de Ciberteque y me gustaría saber más información para participar.");

  useEffect(() => {
    cargarTorneos();
  }, []);

  // 🎲 LOS CAÍDOS DEL SORTEO, según el camino: en esta página el
  // «eliminado» salía solo de la marca manual (puntos < 0), así
  // que un jugador cuyo equipo ya perdió su llave en la cancha se
  // veía vivo. Se derivan con la MISMA tubería del tablero
  // «Camino a la final» (prepararCaminoFinal), igual que en el
  // ranking de la app: un solo estado para todas las vistas.
  const quinielaTab =
    quinielasDisponibles.find(q => q.id === tabActivaId) || null;
  const ceremoniaSorteo = useCeremoniaSorteo(quinielaTab);
  const {
    realizado: ceremoniaRealizada,
    asignaciones: ceremoniaAsignaciones,
    partidos: ceremoniaPartidos,
    siembra: ceremoniaSiembra,
    equiposBombo: ceremoniaEquiposBombo,
  } = ceremoniaSorteo;
  const eliminadosCamino = useMemo(() => {
    if (quinielaTab?.modalidad !== 'sorteo' || !ceremoniaRealizada) {
      return new Set<string>();
    }
    const { camino } = prepararCaminoFinal({
      asignaciones: ceremoniaAsignaciones,
      partidos: ceremoniaPartidos,
      siembra: ceremoniaSiembra,
      ordenBombo: ceremoniaEquiposBombo.map((e) => e.nombre),
      cantidadEquipos: ceremoniaEquiposBombo.length,
    });
    return ticketsEliminadosCamino(camino);
  }, [
    quinielaTab,
    ceremoniaRealizada,
    ceremoniaAsignaciones,
    ceremoniaPartidos,
    ceremoniaSiembra,
    ceremoniaEquiposBombo,
  ]);

  const cargarTorneos = async () => {
    setCargando(true);
    try {
      const { data: quinielas, error } = await supabase
        .from('quinielas')
        .select('id, nombre_jornada, modalidad, estado, goles_totales_real, fecha_cierre, tipo_premiacion')
        .order('fecha_cierre', { ascending: false })
        .limit(10);

      if (error) throw error;

      let torneosAMostrar: any[] = [];
      const now = new Date();

      if (quinielas && quinielas.length > 0) {
        const abiertas = quinielas.filter(q => q.estado?.toLowerCase() === 'abierta');

        if (abiertas.length > 0) {
          const enJuego: any[] = [];
          const proximas: any[] = [];

          abiertas.forEach(q => {
            const fcStr = q.fecha_cierre || '';
            const d = new Date(fcStr.includes('Z') || fcStr.includes('+') ? fcStr : `${fcStr}Z`);
            if (!isNaN(d.getTime()) && d <= now) {
              enJuego.push(q);
            } else {
              proximas.push(q);
            }
          });

          proximas.sort((a, b) => new Date(a.fecha_cierre).getTime() - new Date(b.fecha_cierre).getTime());
          torneosAMostrar = [...enJuego, ...proximas];
        } else {
          const cerradas = quinielas.filter(q => q.estado?.toLowerCase() === 'cerrada');
          if (cerradas.length > 0) torneosAMostrar = [cerradas[0]];
        }
      }

      setQuinielasDisponibles(torneosAMostrar);
      if (torneosAMostrar.length > 0) {
        setTabActivaId(torneosAMostrar[0].id);
      }
    } catch (error) {
      console.error("Error cargando torneos", error);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (tabActivaId) {
      setBusqueda(''); 
      setLimiteVisible(20);
      cargarRankingDeQuiniela(tabActivaId);
    }
  }, [tabActivaId, quinielasDisponibles]);

  const cargarRankingDeQuiniela = async (idQuiniela: string) => {
    setProgresoTorneo(null);
    const quiniela = quinielasDisponibles.find(q => q.id === idQuiniela);
    if (!quiniela) return;

    const now = new Date();
    const fcStr = quiniela.fecha_cierre || '';
    const fechaCierre = new Date(fcStr.includes('Z') || fcStr.includes('+') ? fcStr : `${fcStr}Z`);
    const esFaseRegistro = quiniela.estado?.toLowerCase() === 'abierta' && fechaCierre > now;

    try {
      const { data: tickets, error } = await supabase
        .from('tickets')
        .select(`
          id, puntos_totales, prediccion_goles_total, fecha_creacion,
          usuarios ( nombre, avatar_url )
        `)
        .eq('quiniela_id', idQuiniela);

      if (error) throw error;

      const { data: partidos } = await supabase
        .from('partidos')
        .select('id, resultado_real, es_final, fecha_hora, fecha_hora_partido, goles_local, goles_visitante')
        .eq('quiniela_id', idQuiniela);

      if (partidos && partidos.length > 0) {
        let finalizados = 0;
        let enJuego = 0;
        const totales = partidos.length;

        partidos.forEach(p => {
          const esFinalizado = p.es_final === true;
          const fechaStr = p.fecha_hora_partido || p.fecha_hora || '';
          const fechaPartido = new Date(fechaStr.includes('Z') || fechaStr.includes('+') ? fechaStr : `${fechaStr}Z`);
          const yaInicio = !isNaN(fechaPartido.getTime()) && fechaPartido <= now;

          if (esFinalizado) {
            finalizados++;
          } else if (yaInicio) {
            enJuego++;
          }
        });

        const porJugar = totales - finalizados - enJuego;
        setProgresoTorneo({ finalizados, enJuego, porJugar, totales });
      }

      if (tickets) {
        // Total real del desempate: suma de los goles capturados en
        // los partidos (totalGolesEfectivo, la regla compartida); el
        // campo guardado de la quiniela solo es respaldo — se quedaba
        // viejo (en 1 con 16 goles jugados) si nadie guardaba desde
        // el panel del árbitro. Corrección 2026-11-21.
        const golesReales = totalGolesEfectivo(quiniela, partidos || []);
        
        // 1️⃣ PRIMERO: Mapeamos y calculamos la diferencia de goles para todos
        const rankingCalculado = tickets.map((t: any) => {
          const pt = t.puntos_totales || 0;
          const gt = t.prediccion_goles_total || 0;
          const diff = golesReales !== null && golesReales !== undefined 
                       ? Math.abs(gt - golesReales) 
                       : 9999; // 9999 si el torneo no tiene goles reales aún

          return {
            id: t.id,
            nombre: t.usuarios?.nombre || 'Jugador Misterioso',
            avatar: t.usuarios?.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${t.usuarios?.nombre || 'J'}&backgroundColor=1e3a8a&textColor=ffffff`,
            puntos: pt,
            golesTotales: gt,
            golesDiff: diff,
            estaEliminado: pt < 0,
            fechaCreacion: new Date(t.fecha_creacion || 0).getTime(),
            lugar_compartido: false,
            premio_repartido: false
          };
        }).sort((a, b) => {
          // 2️⃣ SEGUNDO: Reglas de Ordenamiento
          if (quiniela.modalidad === 'sorteo') {
            if (a.estaEliminado === b.estaEliminado) return 0;
            return a.estaEliminado ? 1 : -1;
          }
          
          // Fase de Registro -> Puro orden de llegada (El que compró primero, va arriba)
          if (esFaseRegistro) {
             return a.fechaCreacion - b.fechaCreacion;
          }
          
          // Fase de Juego/Cerrada -> Competitivo
          if (b.puntos !== a.puntos) return b.puntos - a.puntos; // Más puntos primero
          if (a.golesDiff !== b.golesDiff) return a.golesDiff - b.golesDiff; // Menos diferencia de goles después
          
          return a.fechaCreacion - b.fechaCreacion; // Desempate final por si alguien lo hizo antes
        });

        // 3️⃣ TERCERO: Asignación de Posiciones (Respetando Empates Exactos)
        let posicionActual = 1;
        for (let i = 0; i < rankingCalculado.length; i++) {
          if (i === 0) {
            rankingCalculado[i].posicion = 1;
          } else {
            const anterior = rankingCalculado[i - 1];
            const actual = rankingCalculado[i];

            if (esFaseRegistro || quiniela.modalidad === 'sorteo') {
              // En fase de registro todos llevan posición normal 1, 2, 3...
              posicionActual = i + 1;
            } else {
              // Verifica si el jugador actual tiene EXACTAMENTE los mismos puntos y misma dif. de goles
              if (actual.puntos === anterior.puntos && actual.golesDiff === anterior.golesDiff) {
                // Mantiene la misma posición que el anterior (Empate)
              } else {
                // Si ya no es empate, salta a la posición real según su índice
                posicionActual = i + 1;
              }
            }
            rankingCalculado[i].posicion = posicionActual;
          }
        }

        // 4️⃣ CUARTO: Marcar lugares compartidos y premios repartidos
        // con la misma verdad de la liquidación (src/lib/empates.ts).
        // En fase de registro o en sorteo no aplica.
        if (quiniela.modalidad !== 'sorteo' && !esFaseRegistro) {
          const marcas = marcarEmpates(rankingCalculado, quiniela.tipo_premiacion);
          rankingCalculado.forEach((j) => {
            const marca = marcas.get(j.id);
            j.lugar_compartido = Boolean(marca?.compartido);
            j.premio_repartido = Boolean(marca?.premioRepartido);
          });
        }

        setRanking(rankingCalculado);
      }
    } catch (error) {
      console.error(error);
    }
  };

  const formatearFechaLocal = (fechaDB: string) => {
    if (!fechaDB) return 'Fecha por definir';
    const fechaUTC = fechaDB.includes('Z') || fechaDB.includes('+') ? fechaDB : `${fechaDB}Z`;
    const d = new Date(fechaUTC);
    if (isNaN(d.getTime())) return 'Fecha inválida';
    return `${d.toLocaleDateString('es-MX')} ${d.toLocaleTimeString('es-MX', {hour: '2-digit', minute:'2-digit', hour12: true}).toUpperCase()}`;
  }

  // 🚀 NATIVA FUNCIÓN COMPARTIR (Abre WhatsApp, Messenger, etc)
  const handleCompartir = async () => {
    const url = window.location.href;
    const titulo = "Club Pronosticos - Ranking Oficial";
    const texto = "¡Checa el ranking oficial de la jornada en vivo! ¿Ya estás participando?";

    if (navigator.share) {
      try {
        await navigator.share({
          title: titulo,
          text: texto,
          url: url,
        });
      } catch (error) {
        console.log("Error al compartir (o cancelado por el usuario):", error);
      }
    } else {
      try {
        await navigator.clipboard.writeText(url);
        alert("¡Enlace copiado! Ya puedes pegarlo y mandarlo a tus amigos.");
      } catch (err) {
        console.error("Error al copiar:", err);
      }
    }
  };

  // En el sorteo se agregan los caídos del camino a los de la
  // marca manual: bajan al fondo (orden estable, como al cargar)
  // y se renumeran las posiciones, que en sorteo son correlativas.
  const rankingConCamino = (() => {
    if (quinielaTab?.modalidad !== 'sorteo' || eliminadosCamino.size === 0) {
      return ranking;
    }
    const marcados = ranking.map(j =>
      eliminadosCamino.has(j.id) && !j.estaEliminado
        ? { ...j, estaEliminado: true }
        : j
    );
    const vivos = marcados.filter(j => !j.estaEliminado);
    const caidos = marcados.filter(j => j.estaEliminado);
    return [...vivos, ...caidos].map((j, i) => ({ ...j, posicion: i + 1 }));
  })();

  const rankingFiltrado = rankingConCamino.filter(jugador =>
    jugador.nombre.toLowerCase().includes(busqueda.toLowerCase())
  );
  
  const rankingMostrado = rankingFiltrado.slice(0, limiteVisible);

  const quinielaActiva = quinielasDisponibles.find(q => q.id === tabActivaId);
  let esFaseRegistro = false;
  let estaEnJuego = false;

  if (quinielaActiva) {
    const fcStr = quinielaActiva.fecha_cierre || '';
    const d = new Date(fcStr.includes('Z') || fcStr.includes('+') ? fcStr : `${fcStr}Z`);
    esFaseRegistro = quinielaActiva.estado?.toLowerCase() === 'abierta' && d > new Date();
    estaEnJuego = quinielaActiva.estado?.toLowerCase() === 'abierta' && d <= new Date();
  }

  if (cargando) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center">
        <div className="w-12 h-12 border-4 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-amber-500 font-black tracking-widest mt-3 text-xs uppercase">Cargando Torneos...</p>
      </div>
    );
  }

  if (!quinielaActiva) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 text-center">
        <h1 className="text-slate-500 font-bold text-sm uppercase tracking-widest">No hay jornadas disponibles.</h1>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 pb-24 font-sans selection:bg-amber-500 selection:text-slate-900 relative">
      
      {/* 🏆 HEADER PUBLICO SÚPER COMPACTO */}
      <div className="bg-gradient-to-b from-blue-950 to-slate-950 pt-5 pb-3 px-4 rounded-b-3xl shadow-lg border-b border-blue-900/50 relative">
        
        {/* BOTÓN DE INICIO / ATRÁS */}
        <a 
          href="/" 
          className="absolute top-4 left-4 bg-slate-900/60 p-2 rounded-xl border border-slate-700 hover:bg-slate-800 transition-colors z-10 flex items-center justify-center shadow-lg"
          title="Ir al inicio"
        >
          <svg className="w-5 h-5 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"></path>
          </svg>
        </a>

        {/* 🚀 NUEVO BOTÓN COMPARTIR (Abre opciones nativas) */}
        <button 
          onClick={handleCompartir}
          className="absolute top-4 right-4 bg-blue-600/80 p-2 rounded-xl border border-blue-500 hover:bg-blue-500 transition-colors z-10 flex items-center justify-center shadow-[0_0_15px_rgba(37,99,235,0.4)]"
          title="Compartir Ranking"
        >
          <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"></path>
          </svg>
        </button>

        <div className="max-w-3xl mx-auto text-center mt-2">
          
          <h1 className="text-2xl md:text-4xl font-black uppercase tracking-widest text-white drop-shadow-md">
            CLUB PRONOSTICOS
          </h1>
          
          <p className="text-blue-400 font-bold uppercase tracking-widest text-[9px] md:text-[11px] mt-0.5 mb-1">
            Ranking Oficial en Vivo
          </p>

          {/* ESTADOS Y BARRA DE PROGRESO DE 3 COLORES */}
          {quinielaActiva.estado?.toLowerCase() === 'cerrada' ? (
            <div className="mt-1 w-full max-w-xs mx-auto text-center">
               <p className="text-red-400 text-[9px] font-black uppercase tracking-widest animate-pulse">🏁 Jornada Finalizada</p>
            </div>
          ) : esFaseRegistro ? (
            <div className="mt-1 bg-slate-900/80 border border-slate-700 py-1.5 px-3 rounded-lg inline-block shadow-inner">
              <p className="text-slate-400 text-[7px] font-bold uppercase tracking-widest">⏳ Cierre de Registros:</p>
              <p className="text-amber-400 font-black text-[10px] md:text-xs">{formatearFechaLocal(quinielaActiva.fecha_cierre)}</p>
            </div>
          ) : estaEnJuego && progresoTorneo ? (
            <div className="mt-1.5 w-full max-w-[280px] mx-auto">
              <div className="flex justify-between items-center mb-1 px-1 text-[7px] md:text-[8px] font-black uppercase tracking-widest">
                 <span className="text-green-500">Fin: {progresoTorneo.finalizados}</span>
                 <span className="text-amber-500">Juego: {progresoTorneo.enJuego}</span>
                 <span className="text-slate-500">Falta: {progresoTorneo.porJugar}</span>
              </div>
              <div className="flex h-1.5 md:h-2 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
                 <div 
                   className="bg-green-500 transition-all duration-500" 
                   style={{ width: `${(progresoTorneo.finalizados / Math.max(progresoTorneo.totales, 1)) * 100}%` }}
                 ></div>
                 <div 
                   className="bg-amber-500 transition-all duration-500" 
                   style={{ width: `${(progresoTorneo.enJuego / Math.max(progresoTorneo.totales, 1)) * 100}%` }}
                 ></div>
              </div>
            </div>
          ) : null}

          {/* SELECTOR DE PESTAÑAS */}
          {quinielasDisponibles.length > 0 && (
            <div className="flex justify-center gap-1.5 mt-3 overflow-x-auto px-2 pb-1">
              {quinielasDisponibles.map(q => (
                <button
                  key={q.id}
                  onClick={() => setTabActivaId(q.id)}
                  className={`px-3 py-1.5 rounded-lg font-black uppercase text-[9px] md:text-[10px] tracking-widest whitespace-nowrap transition-all border ${
                    tabActivaId === q.id
                      ? 'bg-blue-600 text-white border-blue-500 shadow-[0_0_10px_rgba(37,99,235,0.4)]'
                      : 'bg-slate-900 text-slate-400 border-slate-800 hover:bg-slate-800'
                  }`}
                >
                  {q.nombre_jornada}
                </button>
              ))}
            </div>
          )}
          
        </div>
      </div>

      {/* 🔍 BARRA DE BÚSQUEDA */}
      <div className="max-w-2xl mx-auto px-3 mt-4">
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <span className="text-slate-500 text-sm">🔍</span>
          </div>
          <input
            type="text"
            placeholder="Busca tu nombre en el ranking..."
            value={busqueda}
            onChange={(e) => {
              setBusqueda(e.target.value);
              setLimiteVisible(20); // Reiniciar paginación al buscar
            }}
            className="w-full bg-slate-900/80 border border-slate-700 text-white text-xs md:text-sm rounded-xl pl-9 pr-4 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors placeholder:text-slate-500 uppercase font-bold"
          />
        </div>
      </div>

      {/* ⚖️ AVISO DE EMPATES (la regla que aplica la liquidación) */}
      {quinielaActiva.modalidad !== 'sorteo' && (
        <div className="max-w-2xl mx-auto px-3 mt-3">
          <div className="text-center border border-slate-700/60 bg-slate-900/60 text-slate-400 text-[9px] md:text-[10px] px-3 py-2 rounded-lg font-bold uppercase tracking-widest leading-relaxed">
            ⚖️ Si dos o más jugadores empatan en <span className="text-slate-200">puntos</span> y en el <span className="text-slate-200">desempate de goles</span>, comparten el lugar y el premio se reparte entre ellos 🤝
          </div>
        </div>
      )}

      {/* 📊 TABLA DE POSICIONES */}
      <div className="max-w-2xl mx-auto px-3 mt-3 space-y-2">
        {rankingMostrado.length === 0 ? (
          <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-6 text-center">
            <p className="text-slate-500 font-bold uppercase tracking-widest text-[10px]">
              {busqueda ? 'No se encontró a ningún jugador.' : 'Aún no hay participantes registrados.'}
            </p>
          </div>
        ) : (
          <>
            {rankingMostrado.map((jugador) => (
              <div 
                key={jugador.id} 
                className={`flex items-center gap-2 p-2.5 md:p-3 rounded-xl transition-all ${
                  esFaseRegistro ? 'bg-slate-900/40 border border-slate-800' :
                  jugador.posicion === 1 ? 'bg-gradient-to-r from-amber-500/20 to-slate-900 border border-amber-500/50 shadow-md' :
                  jugador.posicion === 2 ? 'bg-gradient-to-r from-slate-300/10 to-slate-900 border border-slate-400/30' :
                  jugador.posicion === 3 ? 'bg-gradient-to-r from-amber-700/20 to-slate-900 border border-amber-700/30' :
                  'bg-slate-900/40 border border-slate-800'
                } ${jugador.estaEliminado ? 'opacity-50 grayscale' : ''}`}
              >
                
                <div className="w-6 h-6 md:w-8 md:h-8 shrink-0 flex items-center justify-center font-black text-base md:text-lg">
                  {esFaseRegistro ? '🎟️' : (
                    jugador.posicion === 1 ? '🥇' : jugador.posicion === 2 ? '🥈' : jugador.posicion === 3 ? '🥉' : (
                      <span className="text-slate-500 text-sm md:text-base">{jugador.posicion}</span>
                    )
                  )}
                </div>

                <img 
                  src={jugador.avatar} 
                  alt={jugador.nombre} 
                  className={`w-8 h-8 md:w-10 md:h-10 rounded-full object-cover border-2 shadow-sm shrink-0 ${
                    !esFaseRegistro && jugador.posicion === 1 ? 'border-amber-500' : 'border-slate-700'
                  }`}
                />

                <div className="flex-1 min-w-0 pl-1">
                  <p className={`font-black uppercase truncate text-[11px] md:text-sm ${
                    !esFaseRegistro && jugador.posicion === 1 ? 'text-amber-400' : 'text-slate-200'
                  }`}>
                    {jugador.nombre}
                  </p>
                  
                  {esFaseRegistro ? (
                     <p className="text-[8px] md:text-[9px] font-bold text-green-500 uppercase tracking-widest mt-0.5">
                       ✅ Registro Confirmado
                     </p>
                  ) : quinielaActiva.modalidad !== 'sorteo' ? (
                    <p className="text-[8px] md:text-[9px] font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                      Goles predichos: {jugador.golesTotales} 
                      {/* Mostrar diferencia de goles si ya la estamos calculando y no es 9999 */}
                      {jugador.golesDiff !== 9999 && (
                        <span className="text-amber-500/80 ml-1">(Dif: {jugador.golesDiff})</span>
                      )}
                    </p>
                  ) : null}

                  {jugador.lugar_compartido && (
                    <p className="text-[8px] md:text-[9px] font-black text-sky-400 uppercase tracking-widest mt-0.5">
                      🤝 Lugar compartido{jugador.premio_repartido ? ' · Premio repartido' : ''}
                    </p>
                  )}

                  {jugador.estaEliminado && (
                    <p className="text-[8px] font-black text-red-500 uppercase tracking-widest mt-0.5">💀 Eliminado</p>
                  )}
                </div>

                {!esFaseRegistro && quinielaActiva.modalidad !== 'sorteo' && (
                  <div className="text-right shrink-0 pl-2 pr-1">
                    <p className="text-xl md:text-2xl font-black text-white leading-none">
                      {jugador.puntos}
                    </p>
                    <p className="text-[7px] md:text-[8px] font-bold text-slate-500 uppercase tracking-widest">Puntos</p>
                  </div>
                )}
              </div>
            ))}
            
            {/* PAGINACIÓN: Botón Ver Más */}
            {limiteVisible < rankingFiltrado.length && (
              <div className="flex justify-center pt-2 pb-4">
                <button 
                  onClick={() => setLimiteVisible(prev => prev + 20)}
                  className="bg-slate-800 text-slate-300 border border-slate-700 font-bold uppercase tracking-widest text-[10px] px-4 py-2 rounded-lg hover:bg-slate-700 transition-colors"
                >
                  Cargar más participantes 👇
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* 🚀 BOTONES FLOTANTES (CTA DOBLE) */}
      <div className="fixed bottom-0 left-0 w-full p-3 bg-gradient-to-t from-slate-950 via-slate-950 to-transparent flex justify-center z-40 pointer-events-none">
        <div className="w-full max-w-sm flex gap-2 pointer-events-auto">
          {/* Botón que abre el MODAL */}
          <button 
            onClick={() => setMostrarModalInfo(true)}
            className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-black uppercase tracking-widest py-3 px-2 rounded-xl shadow-[0_0_15px_rgba(37,99,235,0.3)] flex justify-center items-center gap-1.5 transition-transform active:scale-95"
          >
            <span className="text-sm">🎟️</span> 
            <span className="text-[9px] md:text-[10px]">Participar</span>
          </button>
          
          <a 
            href={`https://wa.me/${NUMERO_WHATSAPP}?text=${MENSAJE_WA}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 bg-green-600 hover:bg-green-500 text-white font-black uppercase tracking-widest py-3 px-2 rounded-xl shadow-[0_0_15px_rgba(22,163,74,0.3)] flex justify-center items-center gap-1.5 transition-transform active:scale-95"
          >
            <span className="text-sm">💬</span> 
            <span className="text-[9px] md:text-[10px]">Más Info</span>
          </a>
        </div>
      </div>

      {/* 🟢 MODAL DE INSTRUCCIONES PASO A PASO */}
      {mostrarModalInfo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm transition-opacity">
          <div className="bg-slate-900 border border-slate-700 p-6 rounded-3xl max-w-sm w-full shadow-2xl relative animate-in fade-in zoom-in duration-200">
            
            <button 
              onClick={() => setMostrarModalInfo(false)} 
              className="absolute top-4 right-4 bg-slate-800 p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
            
            <h3 className="text-lg md:text-xl font-black uppercase tracking-widest text-white mb-4 text-center border-b border-slate-800 pb-3">
              ¿Cómo Participar?
            </h3>
            
            <ol className="space-y-4 mb-6">
              <li className="flex items-start gap-3">
                <div className="bg-blue-600/20 text-blue-500 rounded-full w-7 h-7 flex items-center justify-center font-black shrink-0 text-sm border border-blue-500/30">1</div>
                <p className="text-xs md:text-sm text-slate-300 font-bold leading-snug pt-1">
                  Regístrate o inicia sesión en la plataforma principal.
                </p>
              </li>
              <li className="flex items-start gap-3">
                <div className="bg-amber-600/20 text-amber-500 rounded-full w-7 h-7 flex items-center justify-center font-black shrink-0 text-sm border border-amber-500/30">2</div>
                <p className="text-xs md:text-sm text-slate-300 font-bold leading-snug pt-1">
                  Recarga tu saldo siguiendo las indicaciones en la sección <span className="text-amber-400 uppercase">"Mi Billetera"</span>.
                </p>
              </li>
              <li className="flex items-start gap-3">
                <div className="bg-green-600/20 text-green-500 rounded-full w-7 h-7 flex items-center justify-center font-black shrink-0 text-sm border border-green-500/30">3</div>
                <p className="text-xs md:text-sm text-slate-300 font-bold leading-snug pt-1">
                  Elige la jornada abierta, realiza tus pronósticos y ¡Juega!
                </p>
              </li>
            </ol>
            
            <a 
              href="/" 
              className="w-full bg-blue-600 hover:bg-blue-500 text-white font-black uppercase tracking-widest py-3.5 rounded-xl flex justify-center items-center gap-2 transition-transform active:scale-95 shadow-[0_0_15px_rgba(37,99,235,0.4)] text-sm"
            >
              <span>Ir a la App</span> 🚀
            </a>
          </div>
        </div>
      )}

    </div>
  );
}