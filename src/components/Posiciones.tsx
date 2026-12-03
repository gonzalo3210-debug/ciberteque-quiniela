'use client'
import React, { useState, useEffect, useMemo, Fragment } from 'react'
import { usePosiciones } from '@/hooks/usePosiciones'
import { useInsigniasRanking } from '@/hooks/useInsignias'
import IconosInsignias from '@/components/IconosInsignias'
import { calcularProyeccion } from '@/lib/proyeccion'
import { useCeremoniaSorteo } from '@/hooks/useCeremoniaSorteo'
import {
  prepararCaminoFinal,
  ticketsEliminadosCamino,
} from '@/lib/caminoFinal'
import { marcarEmpates } from '@/lib/empates'
import { useReacciones } from '@/hooks/useReacciones'
import { usePerfilUsuario } from '@/hooks/usePerfilUsuario'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'

// 🔥 LISTA MASIVA DE EMOJIS (El 👍 es el rey y va primero)
const EMOJIS_DISPONIBLES = ['👍', '👎', '❤️', '😂', '🔥', '🐐', '👏', '🥶', '🤡', '👑', '🍀', '🚀', '🎯', '👽', '💀', '💩', '🤯', '😎', '🤬', '🍻', '💸', '🏆', '⚽', '👀', '💯'];

// 🛠️ Función global para los avatares
const getAvatarUrl = (nombre: string, url: string | null) => {
  if (url) return url;
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(nombre)}&background=1e293b&color=3b82f6&size=100&bold=true`;
}

// 🧮 FUNCIÓN MAESTRA DE ORDENAMIENTO (Registros -> Competitivo -> Empates exactos)
const aplicarReglasRanking = (rankingOriginal: any[], esFaseRegistro: boolean, esSorteo: boolean, tipoPremiacion?: string | null) => {
  const rankingProcesado = [...rankingOriginal].sort((a: any, b: any) => {
    // Si es sorteo, los eliminados van al fondo
    if (esSorteo) {
      if (a.estaEliminado === b.estaEliminado) return 0;
      return a.estaEliminado ? 1 : -1;
    }
    
    // Obtener las fechas de creación para el orden de llegada
    const fechaA = new Date(a.fecha_creacion || a.created_at || 0).getTime();
    const fechaB = new Date(b.fecha_creacion || b.created_at || 0).getTime();

    // 1️⃣ FASE DE REGISTRO: Puro orden de llegada (Evita spoilers de goles)
    if (esFaseRegistro) {
       return fechaA - fechaB; 
    }
    
    // 2️⃣ FASE DE JUEGO / CERRADA: Orden competitivo
    if (b.puntos !== a.puntos) return (b.puntos || 0) - (a.puntos || 0);
    
    const diffA = a.golesDiff !== undefined ? a.golesDiff : 9999;
    const diffB = b.golesDiff !== undefined ? b.golesDiff : 9999;
    if (diffA !== diffB) return diffA - diffB;
    
    // 3️⃣ DESEMPATE FINAL: Quien compró el boleto primero
    return fechaA - fechaB;
  });

  // ASIGNACIÓN MATEMÁTICA DE POSICIONES (Respetando empates exactos)
  let posicionActual = 1;
  rankingProcesado.forEach((jugador: any, i: number) => {
    if (i === 0) {
      jugador.posicion_real = 1;
    } else {
      const anterior = rankingProcesado[i - 1];
      if (esFaseRegistro || esSorteo) {
        posicionActual = i + 1; // En registro todos llevan su propio número
      } else {
        const diffActual = jugador.golesDiff !== undefined ? jugador.golesDiff : 9999;
        const diffAnterior = anterior.golesDiff !== undefined ? anterior.golesDiff : 9999;
        
        // Si tienen los mismos puntos Y la misma diferencia, comparten el número de posición
        if (jugador.puntos === anterior.puntos && diffActual === diffAnterior) {
          // Empate exacto: No sumamos la posición
        } else {
          posicionActual = i + 1; // Salto matemático
        }
      }
      jugador.posicion_real = posicionActual;
    }
    // Sobrescribimos para que toda la UI use la posición correcta
    jugador.posicion = jugador.posicion_real;
  });

  // 🤝 MARCAR LUGARES COMPARTIDOS Y PREMIOS REPARTIDOS (solo visual:
  // NO altera posiciones ni el orden). La verdad vive en
  // src/lib/empates.ts, espejo de la liquidación (calcularPremios):
  // comparten lugar 2+ boletos con los mismos puntos Y la misma
  // diferencia de goles real (el centinela 999/9999 no es empate), y
  // el premio se marca "repartido" solo si el grupo empatado ocupa
  // lugares con premio en dinero según el tipo de premiación.
  if (!esSorteo && !esFaseRegistro) {
    const marcas = marcarEmpates(
      rankingProcesado.map((j: any) => ({
        id: j.id,
        puntos: j.puntos || 0,
        golesDiff: j.golesDiff !== undefined ? j.golesDiff : 9999
      })),
      tipoPremiacion
    );
    rankingProcesado.forEach((jugador: any) => {
      const marca = marcas.get(jugador.id);
      jugador.lugar_compartido = Boolean(marca?.compartido);
      jugador.premio_repartido = Boolean(marca?.premioRepartido);
    });
  }

  return rankingProcesado;
};


// 🚀 MODAL DE PERFIL PÚBLICO
const ModalPerfilPublico = ({ 
  usuarioId, 
  onClose, 
  onReaccionar, 
  onAbrirPerfil 
}: { 
  usuarioId: string, 
  onClose: () => void, 
  onReaccionar: (emoji: string) => void,
  onAbrirPerfil: (id: string) => void
}) => {
  const { perfil, estadisticas, equiposInfo, niveles = [], cargando } = usePerfilUsuario({ id: usuarioId });
  const { enviarReaccion, enviando } = useReacciones();

  const { usuario: miUsuario } = useAuth();
  
  const [conteoReacciones, setConteoReacciones] = useState<Record<string, {count: number, me: boolean, usuarios: any[]}>>({});
  
  const [menuReaccionAbierto, setMenuReaccionAbierto] = useState(false);
  const [tooltipListaUsuariosId, setTooltipListaUsuariosId] = useState<string | null>(null);

  useEffect(() => {
    const handleClickFuera = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.reaccion-perfil-interact')) {
        setMenuReaccionAbierto(false);
        setTooltipListaUsuariosId(null);
      }
    };
    document.addEventListener('click', handleClickFuera);
    return () => document.removeEventListener('click', handleClickFuera);
  }, []);

  useEffect(() => {
    const fetchReacciones = async () => {
      const { data } = await supabase.from('reacciones')
        .select(`
          emoji,
          emisor_id,
          usuarios:emisor_id(id, nombre, avatar_url)
        `)
        .eq('entidad_id', usuarioId)
        .eq('entidad_tipo', 'perfil');
        
      if (data) {
        const agrupadas: any = {};
        data.forEach((r: any) => {
          if (!agrupadas[r.emoji]) agrupadas[r.emoji] = { count: 0, me: false, usuarios: [] };
          agrupadas[r.emoji].count += 1;
          
          const esMio = r.emisor_id === miUsuario?.id;
          if (esMio) agrupadas[r.emoji].me = true;

          let uData = Array.isArray(r.usuarios) ? r.usuarios[0] : r.usuarios;
          if(!uData) uData = { nombre: 'Anónimo' };
          
          agrupadas[r.emoji].usuarios.push({
             id: esMio ? miUsuario?.id : uData.id,
             nombre: esMio ? 'Tú' : (uData.nombre || 'Anónimo'),
             avatar_url: uData.avatar_url
          });
        });
        setConteoReacciones(agrupadas);
      }
    };
    if (usuarioId) fetchReacciones();
  }, [usuarioId, miUsuario]);

  const handleReaccion = async (emoji: string) => {
    onReaccionar(emoji);
    setMenuReaccionAbierto(false);
    
    let tipoAccion = 'nueva';
    
    setConteoReacciones(prev => {
      const nuevo = JSON.parse(JSON.stringify(prev)); 
      
      if (nuevo[emoji]?.me) {
        tipoAccion = 'quitar';
        nuevo[emoji].count -= 1;
        nuevo[emoji].me = false;
        nuevo[emoji].usuarios = nuevo[emoji].usuarios.filter((u:any) => u.nombre !== 'Tú');
        if (nuevo[emoji].count <= 0) delete nuevo[emoji];
      } else {
        Object.keys(nuevo).forEach(k => {
          if (nuevo[k].me) {
            tipoAccion = 'cambiar';
            nuevo[k].count -= 1;
            nuevo[k].me = false;
            nuevo[k].usuarios = nuevo[k].usuarios.filter((u:any) => u.nombre !== 'Tú');
            if (nuevo[k].count <= 0) delete nuevo[k];
          }
        });
        
        if (!nuevo[emoji]) nuevo[emoji] = { count: 0, me: false, usuarios: [] };
        nuevo[emoji].count += 1;
        nuevo[emoji].me = true;
        nuevo[emoji].usuarios.push({ 
          id: miUsuario?.id, 
          nombre: 'Tú', 
          avatar_url: miUsuario?.user_metadata?.avatar_url || null 
        });
      }
      return nuevo;
    });

    await enviarReaccion(usuarioId, emoji, 'perfil', usuarioId);
    
    if (miUsuario && miUsuario.id !== usuarioId && tipoAccion !== 'quitar') {
      const textoNotificacion = tipoAccion === 'cambiar' 
        ? `cambió su reacción en tu perfil por un ${emoji}` 
        : `reaccionó a tu perfil con un ${emoji}`;
        
      await supabase.from('notificaciones').insert({
        usuario_emisor_id: miUsuario.id,
        usuario_receptor_id: usuarioId,
        tipo: 'reaccion',
        contenido: textoNotificacion
      });
    }
  };

  const renderTooltipUsuarios = (data: any) => {
    const listaUsuarios = Array.isArray(data.usuarios) ? data.usuarios : [];
    return (
      <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-[999] bg-slate-900 border border-slate-700 rounded-xl p-2.5 shadow-2xl min-w-[160px] animate-in zoom-in-95" onClick={(e) => e.stopPropagation()}>
        <span className="text-[10px] uppercase font-black text-slate-400 mb-2 block tracking-widest border-b border-slate-800 pb-1.5 text-center">Reacciones</span>
        <div className="max-h-36 overflow-y-auto flex flex-col gap-1 custom-scrollbar">
          {listaUsuarios.length > 0 ? (
            listaUsuarios.map((u: any, idx: number) => {
              const nombre = typeof u === 'string' ? u : (u.nombre || 'Anónimo');
              const avatar = typeof u === 'string' ? null : u.avatar_url;
              const userId = typeof u === 'string' ? null : u.id;

              return (
                <div 
                  key={idx} 
                  onClick={(e) => {
                    e.stopPropagation();
                    if (userId) {
                      setTooltipListaUsuariosId(null);
                      setMenuReaccionAbierto(false);
                      onAbrirPerfil(userId);
                    }
                  }}
                  className={`flex items-center gap-2 p-1.5 rounded-lg transition-colors ${userId ? 'cursor-pointer hover:bg-slate-800' : ''}`}
                >
                  <img src={getAvatarUrl(nombre, avatar)} className="w-5 h-5 rounded-full border border-slate-600 shrink-0 object-cover bg-slate-900" />
                  <span className={`text-[10px] truncate font-medium ${nombre === 'Tú' ? 'text-amber-400' : 'text-slate-200'}`}>{nombre}</span>
                </div>
              );
            })
          ) : (
            <span className="text-[9px] text-slate-500 text-center italic w-full block py-1">Detalles no disponibles</span>
          )}
        </div>
      </div>
    );
  };

  if (cargando || !perfil) {
    return (
      <div className="fixed inset-0 z-[120] bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="animate-pulse flex flex-col items-center">
           <div className="w-24 h-24 bg-slate-800 rounded-full mb-4"></div>
           <div className="w-32 h-6 bg-slate-800 rounded"></div>
        </div>
      </div>
    );
  }

  const logoEquipoFav = equiposInfo?.find((e: any) => e.nombre?.toLowerCase().trim() === perfil.equipo_favorito?.toLowerCase().trim())?.logo_url;
  const logoPaisFav = equiposInfo?.find((e: any) => e.nombre?.toLowerCase().trim() === perfil.pais_favorito?.toLowerCase().trim())?.logo_url;
  const avatarMostrado = perfil.avatar_url || logoEquipoFav || getAvatarUrl(perfil.nombre || 'U', null);
  const usuarioTienePortada = Boolean(perfil?.portada_url && perfil.portada_url.length > 10);
  const portadaMostrada = usuarioTienePortada ? perfil.portada_url : (logoPaisFav || 'https://images.unsplash.com/photo-1518605368461-1e1e1141505c?auto=format&fit=crop&q=80&w=1000');
  
  const rangoEncontrado = niveles.find((n: any) => estadisticas.jugadas >= n.min_jugadas && estadisticas.jugadas <= n.max_jugadas);
  const rangoActual = {
    nombre: rangoEncontrado?.nombre || 'VETERANO',
    icono: rangoEncontrado?.icono || '🛡️',
    bg: rangoEncontrado?.nombre === 'MÍTICO' ? '#dc2626' : (rangoEncontrado?.nombre === 'CAMPEÓN' ? '#f59e0b' : '#a855f7'),
    text: '#ffffff'
  };

  return (
    <div className="fixed inset-0 z-[120] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 cursor-pointer" onClick={onClose}>
      <div className="w-full max-w-sm max-h-[95vh] overflow-y-auto custom-scrollbar bg-slate-950 border-[4px] border-amber-500 rounded-[2.5rem] p-5 flex flex-col relative shadow-2xl text-white cursor-default animate-in zoom-in-95 duration-300 [&::-webkit-scrollbar]:w-0" onClick={e => e.stopPropagation()}>
        
        <button onClick={onClose} className="absolute top-4 right-4 z-50 bg-slate-900/80 hover:bg-slate-800 text-white w-8 h-8 rounded-full flex items-center justify-center border border-slate-700 backdrop-blur-sm transition-colors">✕</button>

        <div className="absolute inset-0 bg-cover bg-center opacity-30" style={{ backgroundImage: `url('${portadaMostrada}')` }}></div>
        <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-b from-amber-600/30 via-slate-950/80 to-slate-950/95 pointer-events-none"></div>

        <div className="flex justify-between items-start relative z-10 w-full mt-2">
          <div className="text-amber-500 font-black tracking-tighter text-2xl leading-none drop-shadow-md">
            CLUB<br/><span className="text-white text-xs uppercase tracking-widest">Pronósticos</span>
          </div>
          {logoEquipoFav && <img src={logoEquipoFav} className="w-12 h-12 object-contain drop-shadow-[0_0_15px_rgba(245,158,11,0.4)]" alt="" />}
        </div>

        <div className="flex flex-col items-center relative z-10 mt-4">
          <div className="relative">
             <img src={avatarMostrado} className="w-32 h-32 rounded-full border-[4px] border-amber-500 object-cover shadow-[0_0_30px_rgba(245,158,11,0.5)] bg-slate-900" />
             <div 
               style={{ backgroundColor: rangoActual.bg, color: rangoActual.text }}
               className="absolute -bottom-3 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full font-black text-[10px] uppercase tracking-widest border-2 border-slate-950 shadow-lg whitespace-nowrap flex items-center gap-1"
             >
               <span>{rangoActual.icono}</span> {rangoActual.nombre}
             </div>
          </div>
          
          <h2 className="text-2xl font-black uppercase mt-6 tracking-tight text-center drop-shadow-lg leading-none max-w-full px-2 break-words">
            {perfil.nombre}
          </h2>
          
          {perfil.biografia ? (
            <p className="text-amber-400 italic text-xs mt-2 text-center max-w-[95%] font-bold leading-tight break-words whitespace-normal">"{perfil.biografia}"</p>
          ) : (
            <p className="text-slate-500 italic text-[10px] mt-2 text-center max-w-[95%] font-bold">Sin estado o frase...</p>
          )}
        </div>

        {/* CONTENEDOR PRINCIPAL DE ESTADÍSTICAS Y REACCIONES COMPACTAS */}
        <div className="w-full bg-slate-900/90 border border-amber-500/40 rounded-2xl p-4 relative z-10 mt-5 shadow-inner flex flex-col">
          <div className="flex justify-around items-center mb-4">
            <div className="text-center">
              <span className="block text-slate-400 text-[9px] uppercase font-bold tracking-widest mb-1">Efectividad Top 3</span>
              <span className="text-2xl font-black text-white drop-shadow-md">{estadisticas.pctPodios}%</span>
            </div>
            <div className="w-[1px] h-8 bg-slate-700/50"></div>
            <div className="text-center">
              <span className="block text-slate-400 text-[9px] uppercase font-bold tracking-widest mb-1">Part. Totales</span>
              <span className="text-2xl font-black text-white drop-shadow-md">{estadisticas.jugadas}</span>
            </div>
          </div>
          
          <div className="flex justify-center items-center gap-4 border-t border-slate-800/80 pt-3">
             <div className="flex items-center gap-1.5"><span className="text-xl">🥇</span><span className="font-black text-lg">{estadisticas.oros}</span></div>
             <div className="flex items-center gap-1.5"><span className="text-xl">🥈</span><span className="font-black text-lg">{estadisticas.platas}</span></div>
             <div className="flex items-center gap-1.5"><span className="text-xl">🥉</span><span className="font-black text-lg">{estadisticas.bronces}</span></div>
          </div>

          {estadisticas.actividad?.historial && estadisticas.actividad.historial.length > 0 && (
            <div className="flex justify-center items-center gap-1.5 mt-4 pt-3 border-t border-slate-800/80">
              <span className="text-[8px] text-slate-500 font-bold uppercase tracking-widest mr-1">Racha:</span>
              {[...estadisticas.actividad.historial].reverse().map((t: any, i: number) => {
                let icon = '🔴';
                if (t.ranking?.posicion === 1) icon = '🥇';
                else if (t.ranking?.posicion === 2) icon = '🥈';
                else if (t.ranking?.posicion === 3) icon = '🥉';
                else if (t.ranking?.posicion <= 5) icon = '🟢';
                return <span key={i} className="text-base drop-shadow-md" title={`Lugar #${t.ranking?.posicion}`}>{icon}</span>
              })}
            </div>
          )}

          {/* 🚀 SECCIÓN DE REACCIONES ULTRACÓMPACTA (SIN TÍTULO) */}
          <div className="w-full mt-3 pt-3 border-t border-slate-800/80 flex flex-col items-center">
            <div className="flex flex-wrap justify-center items-center gap-1.5 w-full reaccion-perfil-interact relative">
              {Object.entries(conteoReacciones).map(([emoji, data]) => {
                const isTooltipOpen = tooltipListaUsuariosId === emoji;
                return (
                  <div key={emoji} className="relative">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setTooltipListaUsuariosId(isTooltipOpen ? null : emoji);
                        setMenuReaccionAbierto(false);
                      }}
                      className={`flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full border transition-all hover:scale-105 shadow-sm ${
                        data.me ? 'bg-amber-500/20 border-amber-500/50 text-amber-300' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}
                    >
                      <span className="text-sm">{emoji}</span><span className="font-bold">{data.count}</span>
                    </button>
                    {isTooltipOpen && renderTooltipUsuarios(data)}
                  </div>
                );
              })}

              <div className="relative">
                <button
                  disabled={enviando}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuReaccionAbierto(!menuReaccionAbierto);
                    setTooltipListaUsuariosId(null);
                  }}
                  className="w-7 h-7 bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center rounded-full transition-colors border border-slate-700 shadow-sm disabled:opacity-50"
                  title="Reaccionar al perfil"
                >
                  <span className="text-[11px]">💬</span>
                </button>
                
                {menuReaccionAbierto && (
                  <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-[999] grid grid-cols-5 gap-1.5 bg-slate-900 border border-slate-700 p-2 rounded-xl shadow-2xl animate-in zoom-in-95 w-[200px]">
                    {EMOJIS_DISPONIBLES.map(emoji => (
                      <button
                        key={emoji}
                        disabled={enviando}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReaccion(emoji);
                        }}
                        className="text-lg md:text-xl hover:scale-125 transition-transform disabled:opacity-50 flex items-center justify-center p-1 rounded hover:bg-slate-800"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}

export default function Posiciones() {
  const { usuario } = useAuth(); 

  const {
    quinielasAbiertas,
    quinielaActiva,
    historial,
    cargando,
    errorCarga,
    setQuinielaActiva,
    recargarDatos
  } = usePosiciones()

  // 🎲 EL CAMINO DEL SORTEO, para el ranking: el «En Juego» del
  // bombo salía solo de la marca manual del árbitro (puntos < 0),
  // así que un pase cuyo equipo ya cayó en la cancha (perdió su
  // llave de cuartos, semifinal…) se seguía viendo vivo. Aquí se
  // derivan los caídos con la MISMA tubería del tablero «Camino a
  // la final» (prepararCaminoFinal): el estado es uno solo para
  // todas las vistas. El hook no trabaja fuera del sorteo.
  const ceremoniaSorteo = useCeremoniaSorteo(quinielaActiva)
  const {
    realizado: ceremoniaRealizada,
    asignaciones: ceremoniaAsignaciones,
    partidos: ceremoniaPartidos,
    siembra: ceremoniaSiembra,
    equiposBombo: ceremoniaEquiposBombo,
  } = ceremoniaSorteo
  const eliminadosCamino = useMemo(() => {
    if (quinielaActiva?.modalidad !== 'sorteo' || !ceremoniaRealizada) {
      return new Set<string>()
    }
    const { camino } = prepararCaminoFinal({
      asignaciones: ceremoniaAsignaciones,
      partidos: ceremoniaPartidos,
      siembra: ceremoniaSiembra,
      ordenBombo: ceremoniaEquiposBombo.map((e) => e.nombre),
      cantidadEquipos: ceremoniaEquiposBombo.length,
    })
    return ticketsEliminadosCamino(camino)
  }, [
    quinielaActiva,
    ceremoniaRealizada,
    ceremoniaAsignaciones,
    ceremoniaPartidos,
    ceremoniaSiembra,
    ceremoniaEquiposBombo,
  ])

  const { enviarReaccion, enviando } = useReacciones();

  // 🏅 Insignias de todos los jugadores (historial cerrado del Club,
  // calculado al vuelo en 3 consultas; ver src/hooks/useInsignias.ts).
  const { insigniasPorUsuario } = useInsigniasRanking();
  
  const [menuReaccionAbierto, setMenuReaccionAbierto] = useState<string | null>(null);
  const [tooltipListaUsuariosId, setTooltipListaUsuariosId] = useState<string | null>(null);
  
  const [animacionesFlotantes, setAnimacionesFlotantes] = useState<{id: number, emoji: string}[]>([]);
  const [quinielaExpandidaId, setQuinielaExpandidaId] = useState<string | null>(null)
  const [jugadorExpandidoId, setJugadorExpandidoId] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('');
  
  const [perfilPublicoAbierto, setPerfilPublicoAbierto] = useState<string | null>(null);

  // 📊 Proyección en vivo: vista alterna del ranking (la oficial es la
  // de siempre y sigue siendo la predeterminada).
  const [vistaRanking, setVistaRanking] = useState<'oficial' | 'envivo'>('oficial');

  const proyeccionActiva = useMemo(() => {
    if (!quinielaActiva || quinielaActiva.modalidad === 'sorteo') return null;
    const ticketsTabla = (quinielaActiva.ranking || []).map((r: any) => ({
      id: r.id,
      usuario_id: r.usuario_id,
      prediccion_goles_total: r.prediccionGoles,
      pronosticos: r.pronosticos || []
    }));
    return calcularProyeccion(
      { modalidad: quinielaActiva.modalidad, goles_totales_real: quinielaActiva.goles_totales_real },
      ticketsTabla,
      quinielaActiva.partidos || []
    );
  }, [quinielaActiva]);

  const toggleExpandirHistorial = (id: string) => setQuinielaExpandidaId(prevId => prevId === id ? null : id)
  const toggleExpandirJugador = (id: string) => setJugadorExpandidoId(prevId => prevId === id ? null : id)

  useEffect(() => {
    const handleClickFuera = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.reaccion-interact')) return;
      setMenuReaccionAbierto(null);
      setTooltipListaUsuariosId(null);
    };
    document.addEventListener('click', handleClickFuera);
    return () => document.removeEventListener('click', handleClickFuera);
  }, []);

  const obtenerIdReceptorReal = (jugador: any): string | null => {
    if (!jugador) return null;
    let idRealUsuario = null;
    if (jugador.usuario_id) idRealUsuario = jugador.usuario_id;
    else if (jugador.usuarios?.id) idRealUsuario = jugador.usuarios.id;
    
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (idRealUsuario && uuidRegex.test(String(idRealUsuario).trim())) return String(idRealUsuario).trim();
    return null;
  };

  const dispararAnimacion = (emoji: string) => {
    const nuevaAnimacion = { id: Date.now(), emoji };
    setAnimacionesFlotantes(prev => {
      const next = [...prev, nuevaAnimacion];
      if (next.length > 15) return next.slice(next.length - 15);
      return next;
    });
    
    setTimeout(() => {
      setAnimacionesFlotantes(prev => prev.filter(a => a.id !== nuevaAnimacion.id));
    }, 2000);
  };

  const handleEnviarReaccion = async (receptorId: string, emoji: string, ticketId: string) => {
    dispararAnimacion(emoji);
    setMenuReaccionAbierto(null);
    setTooltipListaUsuariosId(null);

    let tipoAccion = 'nueva';

    if (quinielaActiva) {
      const nuevaQuiniela = { ...quinielaActiva };
      nuevaQuiniela.ranking = nuevaQuiniela.ranking.map((jugador: any) => {
        if (jugador.id === ticketId) {
          const nuevoConteo = JSON.parse(JSON.stringify(jugador.conteoReacciones || {}));
          
          if (nuevoConteo[emoji]?.me) {
            tipoAccion = 'quitar';
            nuevoConteo[emoji].count -= 1;
            nuevoConteo[emoji].me = false;
            nuevoConteo[emoji].usuarios = nuevoConteo[emoji].usuarios.filter((u:any) => u.nombre !== 'Tú');
            if (nuevoConteo[emoji].count <= 0) delete nuevoConteo[emoji];
          } else {
            Object.keys(nuevoConteo).forEach(key => {
              if (nuevoConteo[key]?.me) {
                tipoAccion = 'cambiar';
                nuevoConteo[key].count -= 1;
                nuevoConteo[key].me = false;
                nuevoConteo[key].usuarios = nuevoConteo[key].usuarios.filter((u:any) => u.nombre !== 'Tú');
                if (nuevoConteo[key].count <= 0) delete nuevoConteo[key];
              }
            });
            
            if (!nuevoConteo[emoji]) nuevoConteo[emoji] = { count: 0, me: false, usuarios: [] };
            nuevoConteo[emoji].count += 1;
            nuevoConteo[emoji].me = true;
            nuevoConteo[emoji].usuarios.push({ 
              id: usuario?.id, 
              nombre: 'Tú', 
              avatar_url: usuario?.user_metadata?.avatar_url || null 
            });
          }
          return { ...jugador, conteoReacciones: nuevoConteo };
        }
        return jugador;
      });
      setQuinielaActiva(nuevaQuiniela);
    }

    await enviarReaccion(receptorId, emoji, 'jugada', ticketId);

    if (usuario && usuario.id !== receptorId && tipoAccion !== 'quitar') {
      const textoNotificacion = tipoAccion === 'cambiar' 
        ? `cambió su reacción por un ${emoji}` 
        : `reaccionó a tu jugada con un ${emoji}`;

      await supabase.from('notificaciones').insert({
        usuario_emisor_id: usuario.id,
        usuario_receptor_id: receptorId,
        tipo: 'reaccion',
        contenido: textoNotificacion
      });
    }
  };

  const renderTooltipUsuarios = (data: any) => {
    let listaUsuarios: any[] = [];
    if (Array.isArray(data.usuarios) && data.usuarios.length > 0) {
      listaUsuarios = data.usuarios;
    }

    return (
      <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-[999] bg-slate-900 border border-slate-700 rounded-xl p-2.5 shadow-2xl min-w-[160px] animate-in zoom-in-95" onClick={(e) => e.stopPropagation()}>
        <span className="text-[10px] uppercase font-black text-slate-400 mb-2 block tracking-widest border-b border-slate-800 pb-1.5 text-center">Reacciones</span>
        <div className="max-h-36 overflow-y-auto flex flex-col gap-1 custom-scrollbar">
          {listaUsuarios.length > 0 ? (
            listaUsuarios.map((u: any, idx: number) => {
              const nombre = typeof u === 'string' ? u : (u.nombre || 'Anónimo');
              const avatar = typeof u === 'string' ? null : u.avatar_url;
              const userId = typeof u === 'string' ? null : (u.id || u.usuario_id);

              return (
                <div 
                  key={idx}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (userId) {
                      setTooltipListaUsuariosId(null);
                      setMenuReaccionAbierto(null);
                      setPerfilPublicoAbierto(userId);
                    }
                  }} 
                  className={`flex items-center gap-2 p-1.5 rounded-lg transition-colors ${userId ? 'cursor-pointer hover:bg-slate-800' : ''}`}
                >
                  <img src={getAvatarUrl(nombre, avatar)} className="w-5 h-5 rounded-full border border-slate-600 shrink-0 object-cover bg-slate-900" />
                  <span className={`text-[10px] truncate font-medium ${nombre === 'Tú' ? 'text-amber-400' : 'text-slate-200'}`}>{nombre}</span>
                </div>
              );
            })
          ) : (
            <span className="text-[9px] text-slate-500 text-center italic w-full block py-1">Detalles no disponibles</span>
          )}
        </div>
      </div>
    );
  };

  if (cargando) {
    return (
      <div className="w-full max-w-4xl mt-6 animate-pulse space-y-4 px-2">
        <div className="flex justify-center gap-2 mb-4">
          <div className="h-8 bg-slate-800 rounded-lg w-24"></div>
          <div className="h-8 bg-slate-800 rounded-lg w-24"></div>
        </div>
        <div className="h-44 bg-slate-800 rounded-2xl w-full"></div>
        <div className="h-64 bg-slate-800/80 rounded-xl w-full border border-slate-800"></div>
      </div>
    )
  }

  if (errorCarga) {
    return (
      <div className="w-full max-w-md mx-auto mt-10 p-6 bg-red-950/30 border border-red-900/50 rounded-2xl text-center shadow-xl animate-in fade-in">
        <span className="text-4xl mb-3 block">📡</span>
        <h3 className="text-red-400 font-black uppercase tracking-widest text-lg mb-2">Error de Conexión</h3>
        <p className="text-slate-400 text-sm mb-4">{errorCarga}</p>
        <button onClick={() => recargarDatos()} className="bg-red-900/50 hover:bg-red-800 text-red-200 px-6 py-2 rounded-xl font-bold transition-colors">
          Reintentar
        </button>
      </div>
    )
  }

  if (!quinielaActiva) return <div className="text-slate-500 italic text-center mt-10 text-sm">No hay datos de quinielas disponibles.</div>

  const totalJugadores = quinielaActiva.ranking.length
  const partidosTerminados = quinielaActiva.partidos?.filter((p: any) => p.es_final).length || 0
  
  const fechaCierre = new Date(quinielaActiva.fecha_cierre)
  const yaPasoCierre = new Date().getTime() >= fechaCierre.getTime()
  const mostrarPicks = quinielaActiva.estado?.trim().toLowerCase() === 'cerrada' || yaPasoCierre
  const esFaseRegistro = quinielaActiva.estado?.trim().toLowerCase() === 'abierta' && !yaPasoCierre
  const esSorteo = quinielaActiva.modalidad === 'sorteo'
  const esPromo = quinielaActiva.tipo_premiacion?.toLowerCase().includes('promo')

  // 🚀 APLICAR ORDENAMIENTO CORRECTO AL RANKING PRINCIPAL
  // En el sorteo, los caídos según el camino se marcan ANTES de
  // ordenar: así bajan al fondo del bombo y se pintan apagados con
  // su «Eliminado», igual que en el tablero. La marca manual del
  // árbitro (puntos < 0) se respeta tal cual: esto solo AGREGA a
  // los que cayeron en la cancha y aún no traían la marca.
  const rankingBase =
    esSorteo && eliminadosCamino.size > 0
      ? quinielaActiva.ranking.map((jugador: any) =>
          eliminadosCamino.has(jugador.id) && !jugador.estaEliminado
            ? { ...jugador, estaEliminado: true }
            : jugador
        )
      : quinielaActiva.ranking
  const rankingProcesado = aplicarReglasRanking(rankingBase, esFaseRegistro, esSorteo, quinielaActiva.tipo_premiacion);

  const rankingFiltrado = rankingProcesado.filter((jugador: any) => 
    jugador.nombre.toLowerCase().includes(busqueda.toLowerCase())
  );

  // 📊 Filas de la proyección (parciales + finales) con el movimiento
  // contra la tabla de solo finales. Si dejan de haber partidos en
  // vivo, la vista vuelve sola a la oficial.
  const vistaEnVivoActiva = vistaRanking === 'envivo' && Boolean(proyeccionActiva?.hayEnVivo);
  const filasProyeccionBase = vistaEnVivoActiva && proyeccionActiva
    ? proyeccionActiva.tablaProyeccion
        .map((f: any) => {
          const datos = quinielaActiva.ranking.find((r: any) => r.id === f.ticketId);
          const detalle = proyeccionActiva.porTicket[f.ticketId];
          return {
            ...f,
            nombre: datos?.nombre || 'Jugador',
            avatar_url: datos?.avatar_url || null,
            movimiento: detalle?.movimiento ?? 0,
            puntosEnVivo: f.puntos - (detalle?.puntosSoloFinales ?? f.puntos)
          };
        })
    : [];
  // 🤝 La provisional también marca empates exactos en zona de
  // premio (con su caveat de provisional en el chip). La diferencia
  // sale de los goles reales capturados: sin goles reales vale el
  // centinela y nadie se marca, igual que en la oficial.
  const marcasProvisional = marcarEmpates(
    filasProyeccionBase.map((f: any) => ({ id: f.ticketId, puntos: f.puntos, golesDiff: f.golesDiff })),
    quinielaActiva.tipo_premiacion
  );
  const filasProyeccion = filasProyeccionBase.filter((f: any) => f.nombre.toLowerCase().includes(busqueda.toLowerCase()));

  const opcionesFecha: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', hour: '2-digit', minute:'2-digit' };
  const fechaTextoVisible = fechaCierre.toLocaleDateString('es-MX', opcionesFecha).replace(',', ' a las');

  return (
    <div className="w-full max-w-4xl mt-2 animate-in fade-in duration-500 mb-20 space-y-6 relative">
      
      {perfilPublicoAbierto && (
        <ModalPerfilPublico 
          usuarioId={perfilPublicoAbierto} 
          onClose={() => setPerfilPublicoAbierto(null)}
          onReaccionar={dispararAnimacion}
          onAbrirPerfil={setPerfilPublicoAbierto}
        />
      )}

      <div className="pointer-events-none fixed inset-0 z-[100] overflow-hidden flex items-end justify-center pb-20">
        {animacionesFlotantes.map((anim) => (
          <div
            key={anim.id}
            className="absolute animate-bounce text-6xl drop-shadow-[0_0_15px_rgba(255,255,255,0.4)] transition-all duration-1000 ease-out z-[9999]"
            style={{
              transform: `translateY(-${Math.random() * 200 + 100}px) translateX(${Math.random() * 100 - 50}px)`,
              opacity: 0
            }}
            ref={(el) => {
              if (el) setTimeout(() => { el.style.opacity = '1'; }, 50);
              if (el) setTimeout(() => { el.style.opacity = '0'; }, 2000);
            }}
          >
            {anim.emoji}
          </div>
        ))}
      </div>

      <section>
        {quinielasAbiertas.length > 1 && (
          <div className="flex flex-wrap gap-1.5 mb-4 bg-slate-900/50 p-2 rounded-xl border border-slate-800 shadow-inner justify-center">
            {quinielasAbiertas.map(qa => (
              <button
                key={qa.id}
                onClick={() => { 
                  setQuinielaActiva(qa); 
                  setJugadorExpandidoId(null); 
                  setBusqueda('');
                  setVistaRanking('oficial');
                }}
                className={`px-3 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase transition-all ${
                  quinielaActiva?.id === qa.id
                    ? 'bg-amber-500 text-slate-900 shadow-md scale-105'
                    : 'bg-slate-950 border border-slate-700 text-slate-500 hover:text-slate-300'
                }`}
              >
                {qa.modalidad === 'sorteo' ? '🎲' : '⚽'} {qa.nombre_jornada} {qa.estado?.trim().toLowerCase() === 'cerrada' ? '(En Juego)' : ''}
              </button>
            ))}
          </div>
        )}

        <div className={`bg-gradient-to-br border p-4 rounded-2xl shadow-[0_0_20px_rgba(245,158,11,0.1)] relative overflow-hidden mb-4 ${esSorteo ? 'from-blue-950/40 to-slate-900 border-blue-500/30' : 'from-amber-950/40 to-slate-900 border-amber-500/30'}`}>
          <div className="absolute -right-4 -top-4 p-2 opacity-5 text-7xl select-none">{esSorteo ? '🎟️' : '💰'}</div>
          
          <h2 className={`text-center text-lg md:text-xl font-black uppercase italic tracking-tight mb-0.5 relative z-10 ${esSorteo ? 'text-blue-400' : 'text-white'}`}>
            {esSorteo ? 'ZONA DE SUPERVIVENCIA' : (quinielaActiva.estado?.trim().toLowerCase() === 'abierta' ? 'RANKING EN VIVO' : 'RESULTADOS EN JUEGO')}
          </h2>
          <p className="text-center text-slate-400 text-[10px] font-black uppercase tracking-widest mb-3">{quinielaActiva.nombre_jornada}</p>
          
          <div className="grid grid-cols-2 gap-2 relative z-10 max-w-md mx-auto">
            <div className="bg-slate-950/60 p-2.5 rounded-xl border border-slate-800/80 text-center shadow-inner">
              <span className="block text-[8px] md:text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-0.5">Participantes</span>
              <span className="text-lg md:text-xl font-black text-white">{totalJugadores}</span>
            </div>
            <div className="bg-slate-950/60 p-2.5 rounded-xl border border-slate-800/80 text-center shadow-inner">
              <span className="block text-[8px] md:text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-0.5">Recaudado</span>
              <span className="text-lg md:text-xl font-black text-white">${quinielaActiva.recaudadoPesos} <span className="text-[10px] text-slate-500">MXN</span></span>
            </div>
          </div>

          <div className={`mt-3 p-3 rounded-xl border text-center relative z-10 ${esSorteo ? 'bg-blue-500/10 border-blue-500/20 shadow-[0_0_15px_rgba(59,130,246,0.1)]' : 'bg-amber-500/10 border-amber-500/20 shadow-[0_0_15px_rgba(245,158,11,0.1)]'}`}>
            {esPromo ? (
              <>
                <span className={`block text-[9px] font-black uppercase tracking-widest mb-0.5 ${esSorteo ? 'text-blue-500' : 'text-amber-500'}`}>🎁 EVENTO PROMOCIONAL 🎁</span>
                <span className={`text-base md:text-lg font-black block ${esSorteo ? 'text-blue-400 drop-shadow-[0_0_8px_rgba(96,165,250,0.3)]' : 'text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.3)]'}`}>
                  {quinielaActiva.tipo_premiacion === 'promo_top2' ? '1 BOLETO AL 1º Y 2º LUGAR' : '1 BOLETO AL GANADOR'}
                </span>
              </>
            ) : (
              <>
                <span className={`block text-[9px] font-black uppercase tracking-widest mb-0.5 ${esSorteo ? 'text-blue-500' : 'text-amber-500'}`}>
                  🏆 PREMIO A REPARTIR 🏆
                </span>
                <span className={`text-2xl md:text-3xl font-black block ${esSorteo ? 'text-blue-400 drop-shadow-[0_0_8px_rgba(96,165,250,0.3)]' : 'text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.3)]'}`}>
                  ${quinielaActiva.premioPesos.toFixed(0)} <span className="text-[10px] md:text-xs uppercase font-bold opacity-80">MXN</span>
                </span>
              </>
            )}
          </div>

          <div className="flex justify-center mt-3 relative z-10">
            <a
              href="/ranking"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 bg-blue-600/20 text-blue-400 border border-blue-500/30 px-4 py-2 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest hover:bg-blue-600/40 hover:text-white transition-all shadow-[0_0_10px_rgba(59,130,246,0.15)]"
            >
              <span className="text-sm">🌍</span> RANKING PUBLICO
            </a>
          </div>

        </div>

        {totalJugadores > 0 && (
          <div className="relative mb-4 max-w-md mx-auto z-10 group">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <span className="text-slate-500 text-sm group-focus-within:text-amber-500 transition-colors">🔍</span>
            </div>
            <input
              type="text"
              placeholder="Buscar jugador..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              className="w-full bg-slate-900/80 border border-slate-700 text-white text-xs rounded-xl pl-9 pr-4 py-2.5 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition-all placeholder:text-slate-500 uppercase font-bold shadow-inner"
            />
            {busqueda && (
              <button 
                onClick={() => setBusqueda('')} 
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300"
              >
                ✖
              </button>
            )}
          </div>
        )}

        {esFaseRegistro && !esSorteo && (
          <div className="mb-3 text-center border border-amber-900/50 bg-amber-950/20 text-amber-500/80 text-[10px] py-1.5 rounded-lg font-bold uppercase tracking-widest">
            🔒 Radiografía oculta hasta el {fechaTextoVisible}
          </div>
        )}

        {!esSorteo && (
          <div className="mb-3 text-center border border-slate-700/60 bg-slate-900/60 text-slate-400 text-[9px] md:text-[10px] px-3 py-2 rounded-lg font-bold uppercase tracking-widest leading-relaxed">
            ⚖️ Desempate: primero los <span className="text-slate-200">puntos</span>; luego, la predicción de <span className="text-slate-200">Goles Totales</span> (quien se acerque más al total real). Si el empate persiste, el lugar se comparte y el premio se reparte en partes iguales 🤝
          </div>
        )}

        {!esSorteo && proyeccionActiva?.hayEnVivo && (
          <div className="mb-3 flex justify-center">
            <div className="inline-flex bg-slate-950 border border-slate-700 rounded-xl p-1 gap-1 shadow-inner">
              <button
                onClick={() => setVistaRanking('oficial')}
                className={`px-3 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest transition-all ${!vistaEnVivoActiva ? 'bg-amber-500 text-slate-900 shadow' : 'text-slate-400 hover:text-slate-200'}`}
              >
                🏆 Oficial
              </button>
              <button
                onClick={() => setVistaRanking('envivo')}
                className={`px-3 py-1.5 rounded-lg text-[10px] md:text-xs font-black uppercase tracking-widest transition-all ${vistaEnVivoActiva ? 'bg-red-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
              >
                🔴 En vivo
              </button>
            </div>
          </div>
        )}

        {vistaEnVivoActiva && (
          <p className="mb-3 text-center border border-red-900/50 bg-red-950/20 text-red-400 text-[9px] md:text-[10px] px-3 py-2 rounded-lg font-bold uppercase tracking-widest leading-relaxed">
            📊 Proyección con marcadores parciales — no es el resultado oficial · El movimiento (▲▼) compara contra la tabla con solo partidos finales
          </p>
        )}

        {vistaEnVivoActiva ? (
          <div className="bg-slate-900/80 rounded-xl border border-red-900/40 shadow-2xl p-3 md:p-5">
            <h3 className="text-center font-black text-red-400 uppercase tracking-widest text-xs mb-1">🔴 Tabla provisional en vivo</h3>
            <p className="text-center text-slate-500 text-[9px] font-bold uppercase tracking-widest mb-4">Si la jornada terminara ahorita</p>
            <div className="flex flex-col gap-1.5">
              {filasProyeccion.map((f: any) => (
                <div key={f.ticketId} className="flex items-center justify-between gap-2 bg-slate-800/60 border border-slate-700/60 rounded-xl px-2.5 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] font-black text-slate-400 bg-slate-950 border border-slate-800 px-1.5 py-0.5 rounded w-8 text-center shrink-0">{f.posicion}°</span>
                    <img src={getAvatarUrl(f.nombre, f.avatar_url)} alt={f.nombre} className="w-6 h-6 md:w-7 md:h-7 rounded-full object-cover bg-slate-900 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-black uppercase text-[10px] md:text-xs text-slate-200 truncate max-w-[120px] md:max-w-[200px] block">{f.nombre}</span>
                      {marcasProvisional.get(f.ticketId)?.compartido && (
                        <span className="block text-[8px] font-black uppercase tracking-widest text-sky-400 mt-0.5">
                          🤝 Lugar compartido{marcasProvisional.get(f.ticketId)?.premioRepartido ? ' · Premio repartido (provisional)' : ''}
                        </span>
                      )}
                    </div>
                    <IconosInsignias resultado={insigniasPorUsuario.get(f.usuarioId)} />
                    {f.movimiento > 0 && <span className="text-[9px] font-black text-green-400 shrink-0">▲{f.movimiento}</span>}
                    {f.movimiento < 0 && <span className="text-[9px] font-black text-red-400 shrink-0">▼{Math.abs(f.movimiento)}</span>}
                    {f.movimiento === 0 && <span className="text-[9px] font-black text-slate-600 shrink-0">—</span>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {f.puntosEnVivo > 0 && (
                      <span className="text-[8px] font-black text-red-400 bg-red-950/60 border border-red-900/60 px-1.5 py-0.5 rounded uppercase">+{f.puntosEnVivo} en vivo</span>
                    )}
                    <span className="bg-slate-950 text-green-400 px-2 py-0.5 rounded border border-slate-700 font-black text-[11px] md:text-xs">{f.puntos} pts</span>
                  </div>
                </div>
              ))}
              {filasProyeccion.length === 0 && (
                <div className="p-6 text-center text-slate-500 text-[10px] font-bold uppercase tracking-widest italic border border-dashed border-slate-700 rounded-xl">
                  {busqueda ? `No se encontró a "${busqueda}"` : 'Sin boletos en esta quiniela.'}
                </div>
              )}
            </div>
          </div>
        ) : esSorteo ? (
           <div className="bg-slate-900/80 rounded-xl border border-blue-900/30 shadow-2xl p-3 md:p-5">
              <h3 className="text-center font-black text-slate-300 uppercase tracking-widest text-xs mb-4">Bombo de Asignaciones</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4">
                 {rankingFiltrado.map((jugador: any) => {
                    const idReceptorSeguro = obtenerIdReceptorReal(jugador);
                    const eq = jugador.equipoAsignado;
                    const eliminado = jugador.estaEliminado;
                    
                    return (
                       <div key={jugador.id} className={`flex items-center justify-between p-3 md:p-4 rounded-xl border transition-all duration-500 ${eliminado ? 'bg-slate-950 border-red-900/40 opacity-50 grayscale' : 'bg-slate-800/80 border-blue-500/40 shadow-[0_0_15px_rgba(37,99,235,0.1)] hover:scale-[1.02]'}`}>
                          
                          <div className="flex items-center gap-3">
                             <div className="relative">
                               <img 
                                 src={getAvatarUrl(jugador.nombre, jugador.avatar_url)} 
                                 onClick={(e) => { e.stopPropagation(); if (idReceptorSeguro) setPerfilPublicoAbierto(idReceptorSeguro); }}
                                 className="w-10 h-10 md:w-12 md:h-12 rounded-full object-cover border-2 border-slate-700 bg-slate-900 cursor-pointer hover:border-amber-400 transition-colors" 
                               />
                               {eliminado && <div className="absolute inset-0 bg-red-950/60 rounded-full flex items-center justify-center text-xl pointer-events-none">❌</div>}
                             </div>
                             <div>
                                <div className="flex items-center gap-1.5">
                                  <span 
                                    onClick={(e) => { e.stopPropagation(); if (idReceptorSeguro) setPerfilPublicoAbierto(idReceptorSeguro); }}
                                    className={`font-black uppercase text-[10px] md:text-xs block max-w-[100px] md:max-w-[120px] truncate cursor-pointer transition-colors ${eliminado ? 'text-slate-500 line-through' : 'text-white hover:text-amber-400'}`}
                                  >
                                    {jugador.nombre}
                                  </span>
                                  
                                  <div className="relative flex items-center z-50 reaccion-interact">
                                    {idReceptorSeguro && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setMenuReaccionAbierto(menuReaccionAbierto === jugador.id ? null : jugador.id);
                                          setTooltipListaUsuariosId(null);
                                        }}
                                        className="text-[10px] bg-slate-800/80 hover:bg-slate-700 text-slate-400 p-1 rounded-full transition-colors border border-slate-700"
                                        title="Tirarle carrilla"
                                      >
                                        💬
                                      </button>
                                    )}
                                    
                                    {menuReaccionAbierto === jugador.id && idReceptorSeguro && (
                                      <div className="absolute z-[999] right-0 top-full mt-2 sm:right-auto sm:left-full sm:top-auto sm:ml-2 grid grid-cols-5 gap-1.5 bg-slate-900 border border-slate-700 p-2 rounded-xl shadow-2xl animate-in zoom-in-95 w-[200px]">
                                        {EMOJIS_DISPONIBLES.map(emoji => (
                                          <button
                                            key={emoji}
                                            disabled={enviando}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleEnviarReaccion(idReceptorSeguro, emoji, jugador.id);
                                            }}
                                            className="text-lg md:text-xl hover:scale-125 transition-transform disabled:opacity-50 flex items-center justify-center p-1 rounded hover:bg-slate-800"
                                          >
                                            {emoji}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                
                                {Object.keys(jugador.conteoReacciones || {}).length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {Object.entries(jugador.conteoReacciones).map(([emoji, data]: [string, any]) => {
                                      const tooltipKey = `${jugador.id}-${emoji}`;
                                      const isTooltipOpen = tooltipListaUsuariosId === tooltipKey;

                                      return (
                                        <div key={emoji} className="relative reaccion-interact">
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setTooltipListaUsuariosId(isTooltipOpen ? null : tooltipKey);
                                              setMenuReaccionAbierto(null);
                                            }}
                                            className={`flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded-full border transition-all hover:scale-105 shadow-sm ${
                                              data.me ? 'bg-amber-500/20 border-amber-500/50 text-amber-300' : 'bg-slate-950 border-slate-700 text-slate-400'
                                            }`}
                                          >
                                            <span>{emoji}</span><span className="font-bold">{data.count}</span>
                                          </button>
                                          {isTooltipOpen && renderTooltipUsuarios(data)}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                
                                {eliminado ? (
                                  <span className="text-[8px] md:text-[9px] text-red-500 font-bold uppercase tracking-widest block mt-0.5">Eliminado</span>
                                ) : (
                                  <span className="text-[8px] md:text-[9px] text-green-400 font-bold uppercase tracking-widest block mt-0.5 animate-pulse">En Juego</span>
                                )}
                             </div>
                          </div>

                          <div className="flex flex-col items-end justify-center pl-3 border-l border-slate-700/50">
                             {eq ? (
                                <>
                                  <div className="w-8 h-8 md:w-10 md:h-10 flex items-center justify-center mb-1">
                                     <img src={eq.logo_url} className={`max-w-full max-h-full object-contain ${eliminado ? 'opacity-40' : ''}`} alt={eq.nombre} />
                                  </div>
                                  <span className={`text-[8px] md:text-[9px] font-black uppercase text-right leading-tight max-w-[90px] ${eliminado ? 'text-slate-600 line-through' : 'text-amber-400'}`}>
                                    {eq.nombre}
                                  </span>
                                </>
                             ) : (
                                <span className="text-[10px] text-slate-500 italic flex items-center gap-1 font-bold">
                                  <span className="animate-spin text-sm">🎲</span> Girando...
                                </span>
                             )}
                          </div>
                       </div>
                    )
                 })}
                 
                 {quinielaActiva.ranking.length === 0 && (
                   <div className="col-span-full p-8 text-center text-slate-500 text-[10px] md:text-xs font-bold uppercase tracking-widest italic border border-dashed border-slate-700 rounded-xl">
                     La sala del sorteo está vacía.
                   </div>
                 )}
                 {rankingFiltrado.length === 0 && busqueda !== '' && (
                   <div className="col-span-full p-8 text-center text-slate-500 text-[10px] md:text-xs font-bold uppercase tracking-widest italic border border-dashed border-slate-700 rounded-xl">
                     No se encontró a "{busqueda}"
                   </div>
                 )}
              </div>
           </div>
        ) : (
           <div className="bg-slate-900/80 rounded-xl border border-slate-800 shadow-2xl">
             <div className="overflow-x-visible">
               <table className="w-full text-left border-collapse">
                 <thead>
                   <tr className="bg-slate-950/80 text-[9px] uppercase text-slate-500 tracking-widest border-b border-slate-800">
                     <th className="p-2 w-8 text-center">#</th>
                     <th className="p-2">Jugador</th>
                     <th className="p-2 text-center w-12">Pts</th>
                     <th className="p-2 text-center w-12">Goles</th>
                     <th className="p-2 text-right pr-3">Radiografía</th>
                   </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-800/40">
                   {rankingFiltrado.map((jugador: any) => {
                     const idReceptorSeguro = obtenerIdReceptorReal(jugador);
                     const esLider = jugador.posicion === 1 && totalJugadores > 1 && jugador.puntos > 0 && !esFaseRegistro;
                     const estaExpandido = jugadorExpandidoId === jugador.id

                     return (
                       <Fragment key={jugador.id}>
                         <tr
                           onClick={() => mostrarPicks && toggleExpandirJugador(jugador.id)}
                           className={`transition-colors hover:bg-slate-800/50 ${mostrarPicks ? 'cursor-pointer' : ''} ${esLider ? 'bg-gradient-to-r from-amber-900/15 to-transparent' : ''} ${estaExpandido ? 'bg-slate-800/30' : ''}`}
                         >
                           <td className="p-2 text-center">
                             {esFaseRegistro ? (
                                <span className="text-base drop-shadow-md block" title="Boleto Confirmado">🎟️</span>
                             ) : jugador.posicion === 1 && partidosTerminados > 0 ? (
                                <span className="text-lg drop-shadow-md block">🥇</span>
                             ) : jugador.posicion === 2 && partidosTerminados > 0 ? (
                                <span className="text-base block">🥈</span>
                             ) : jugador.posicion === 3 && partidosTerminados > 0 ? (
                                <span className="text-base block">🥉</span>
                             ) : (
                                <span className="text-[10px] font-black text-slate-500 bg-slate-950 border border-slate-800 px-1.5 py-0.5 rounded">{jugador.posicion}</span>
                             )}
                           </td>
                           
                           <td className="p-2">
                             <div className="flex items-center gap-2">
                               <div 
                                 className={`relative shrink-0 rounded-full border-2 cursor-pointer hover:border-amber-400 transition-colors ${esLider ? 'border-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.3)]' : 'border-slate-700'}`}
                                 onClick={(e) => { e.stopPropagation(); if (idReceptorSeguro) setPerfilPublicoAbierto(idReceptorSeguro); }}
                               >
                                 <img src={getAvatarUrl(jugador.nombre, jugador.avatar_url)} alt={jugador.nombre} className="w-6 h-6 md:w-7 md:h-7 rounded-full object-cover bg-slate-900" />
                               </div>
                               <div>
                                 <div className="flex items-center gap-1.5 relative">
                                   <span 
                                     onClick={(e) => { e.stopPropagation(); if (idReceptorSeguro) setPerfilPublicoAbierto(idReceptorSeguro); }}
                                     className={`font-black uppercase text-[10px] md:text-xs block tracking-tight truncate max-w-[100px] md:max-w-[150px] cursor-pointer hover:text-amber-400 transition-colors ${esLider ? 'text-amber-400' : 'text-slate-200'}`}
                                   >
                                     {jugador.nombre} {esLider && <span className="ml-0.5 text-[9px] pointer-events-none">👑</span>}
                                   </span>
                                   <IconosInsignias resultado={insigniasPorUsuario.get(jugador.usuario_id)} />
                                   
                                   <div className="relative flex items-center z-50 reaccion-interact">
                                     {idReceptorSeguro && (
                                       <button
                                         onClick={(e) => {
                                           e.stopPropagation();
                                           setMenuReaccionAbierto(menuReaccionAbierto === jugador.id ? null : jugador.id);
                                           setTooltipListaUsuariosId(null);
                                         }}
                                         className="text-[10px] bg-slate-800/80 hover:bg-slate-700 text-slate-400 p-1 rounded-full transition-colors border border-slate-700"
                                         title="Tirarle carrilla"
                                       >
                                         💬
                                       </button>
                                     )}
                                     
                                     {menuReaccionAbierto === jugador.id && idReceptorSeguro && (
                                       <div className="absolute z-[999] right-0 top-full mt-2 sm:right-auto sm:left-full sm:top-auto sm:ml-2 grid grid-cols-5 gap-1.5 bg-slate-900 border border-slate-700 p-2 rounded-xl shadow-2xl animate-in zoom-in-95 w-[200px]">
                                         {EMOJIS_DISPONIBLES.map(emoji => (
                                           <button
                                             key={emoji}
                                             disabled={enviando}
                                             onClick={(e) => {
                                               e.stopPropagation();
                                               handleEnviarReaccion(idReceptorSeguro, emoji, jugador.id);
                                             }}
                                             className="text-lg md:text-xl hover:scale-125 transition-transform disabled:opacity-50 flex items-center justify-center p-1 rounded hover:bg-slate-800"
                                            >
                                             {emoji}
                                           </button>
                                         ))}
                                       </div>
                                     )}
                                   </div>
                                 </div>

                                 {jugador.lugar_compartido && (
                                   <span className="block text-[8px] font-black uppercase tracking-widest text-sky-400 mt-0.5">
                                     🤝 Lugar compartido{jugador.premio_repartido ? ' · Premio repartido' : ''}
                                   </span>
                                 )}

                                 {Object.keys(jugador.conteoReacciones || {}).length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {Object.entries(jugador.conteoReacciones).map(([emoji, data]: [string, any]) => {
                                      const tooltipKey = `${jugador.id}-${emoji}`;
                                      const isTooltipOpen = tooltipListaUsuariosId === tooltipKey;

                                      return (
                                        <div key={emoji} className="relative reaccion-interact">
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setTooltipListaUsuariosId(isTooltipOpen ? null : tooltipKey);
                                              setMenuReaccionAbierto(null);
                                            }}
                                            className={`flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded-full border transition-all hover:scale-105 shadow-sm ${
                                              data.me ? 'bg-amber-500/20 border-amber-500/50 text-amber-300' : 'bg-slate-950 border-slate-700 text-slate-400'
                                            }`}
                                          >
                                            <span>{emoji}</span><span className="font-bold">{data.count}</span>
                                          </button>
                                          {isTooltipOpen && renderTooltipUsuarios(data)}
                                        </div>
                                      );
                                    })}
                                  </div>
                                 )}

                                 {mostrarPicks && (
                                   <div className="block md:hidden text-[8px] font-bold text-slate-500 mt-0.5 uppercase tracking-wide">
                                     Dif: {quinielaActiva.goles_totales_real !== null ? jugador.golesDiff : '?'}
                                   </div>
                                 )}
                               </div>
                             </div>
                           </td>
                           
                           <td className="p-2 text-center">
                             <span className={`text-sm md:text-base font-black ${esLider ? 'text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.3)]' : 'text-green-400 drop-shadow-[0_0_4px_rgba(74,222,128,0.15)]'}`}>
                               {esFaseRegistro ? '-' : jugador.puntos}
                             </span>
                           </td>
                           
                           <td className="p-2 text-center">
                             <span className="text-[10px] md:text-xs font-mono font-bold text-slate-300 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                               {mostrarPicks ? jugador.prediccionGoles : '🔒'}
                             </span>
                             {mostrarPicks && quinielaActiva.goles_totales_real !== null && (
                               <span className="hidden md:inline-block text-[8px] font-bold text-amber-500 ml-1">Dif:{jugador.golesDiff}</span>
                             )}
                           </td>
                           
                           <td className="p-2 text-right pr-3">
                             <div className="flex gap-0.5 md:gap-1 justify-end flex-wrap w-full max-w-[180px] ml-auto items-center">
                               {quinielaActiva.partidos.map((p: any, i: number) => {
                                 const pronostico = jugador.pronosticos.find((pr: any) => pr.partido_id === p.id)
                                 const estado = jugador.aciertos[p.id]
                                 
                                 const tieneGoles = p.goles_local !== null && p.goles_visitante !== null
                                 const enVivo = tieneGoles && !p.es_final
                                 
                                 if (!mostrarPicks) {
                                   return (
                                     <div key={p.id} className="w-4 h-4 md:w-5 md:h-5 flex items-center justify-center rounded text-[7px] md:text-[8px] bg-slate-950 border border-slate-800 text-slate-600" title={`Partido ${i+1} Oculto`}>
                                       🔒
                                     </div>
                                   )
                                 }

                                 let bgClass = "bg-slate-950 border-slate-800 text-slate-600"
                                 if (estado === 'acierto_exacto') bgClass = "bg-green-600 border-green-500 text-white shadow-[0_0_5px_rgba(22,163,74,0.3)]"
                                 if (estado === 'acierto_lev') bgClass = "bg-amber-500 border-amber-400 text-slate-900 shadow-[0_0_5px_rgba(245,158,11,0.3)]"
                                 if (estado === 'fallo') bgClass = "bg-red-950/40 border-red-900 text-red-500"
                                 if (estado === 'pendiente' && pronostico) bgClass = "bg-slate-800 border-slate-600 text-slate-300"
                                 
                                 const enVivoClass = enVivo ? "ring-1 ring-red-500 animate-pulse shadow-[0_0_5px_rgba(239,68,68,0.5)]" : ""
                                 
                                 return (
                                   <div key={p.id} className={`w-4 h-4 md:w-5 md:h-5 flex items-center justify-center rounded text-[7px] md:text-[9px] font-black border ${bgClass} ${enVivoClass}`} title={`Partido ${i+1}${enVivo ? ' (EN VIVO)' : ''}`}>
                                     {pronostico ? pronostico.eleccion_usuario : '-'}
                                   </div>
                                 )
                               })}
                               {mostrarPicks && (
                                 <span className="text-[10px] ml-1 text-slate-500">{estaExpandido ? '🔼' : '🔽'}</span>
                               )}
                             </div>
                           </td>
                         </tr>

                         {estaExpandido && mostrarPicks && (
                           <tr className="bg-slate-900 border-b border-slate-800 shadow-inner">
                             <td colSpan={5} className="p-3 md:p-4">
                               <h4 className="text-[9px] md:text-[10px] font-black uppercase text-amber-500 tracking-widest mb-3 flex items-center gap-2">
                                 <span>📡</span> Desglose en Vivo - {jugador.nombre}
                               </h4>
                               <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                 {quinielaActiva.partidos.map((p: any, i: number) => {
                                   const pronostico = jugador.pronosticos.find((pr: any) => pr.partido_id === p.id)
                                   const estado = jugador.aciertos[p.id]
                                   const tieneGoles = p.goles_local !== null && p.goles_visitante !== null
                                   const enVivo = tieneGoles && !p.es_final

                                   let badgeColor = "bg-slate-800 text-slate-400 border-slate-700"
                                   if (estado === 'acierto_exacto') badgeColor = "bg-green-950/40 text-green-400 border-green-900/50"
                                   if (estado === 'acierto_lev') badgeColor = "bg-amber-950/20 text-amber-400 border-amber-900/50"
                                   if (estado === 'fallo') badgeColor = "bg-red-950/30 text-red-400 border-red-900/40"

                                   return (
                                     <div key={p.id} className={`flex flex-col p-2.5 rounded-lg border ${badgeColor} relative overflow-hidden`}>
                                       
                                       <div className="flex justify-between items-start mb-2">
                                         <span className="text-[8px] font-black text-slate-500 uppercase bg-slate-950 px-1 rounded">P{i+1}</span>
                                         {enVivo && <span className="text-[8px] font-black uppercase text-red-500 animate-pulse flex items-center gap-1"><span className="w-1.5 h-1.5 bg-red-500 rounded-full"></span>En Vivo</span>}
                                         {p.es_final && <span className="text-[8px] font-black uppercase text-green-500">✅ Final</span>}
                                         {!tieneGoles && <span className="text-[8px] font-bold uppercase text-slate-500">⏱️ Pendiente</span>}
                                       </div>

                                       <div className="flex justify-between items-center mb-2">
                                         <span className="text-[9px] font-bold uppercase text-slate-300 w-[35%] truncate">{p.equipo_local}</span>
                                         
                                         <div className="bg-slate-950 border border-slate-800 px-2 py-0.5 rounded text-center min-w-[40px]">
                                           {tieneGoles ? (
                                             <span className="text-xs font-black text-white">{p.goles_local} - {p.goles_visitante}</span>
                                           ) : (
                                             <span className="text-[9px] font-bold text-slate-600">VS</span>
                                           )}
                                         </div>

                                         <span className="text-[9px] font-bold uppercase text-slate-300 w-[35%] truncate text-right">{p.equipo_visitante}</span>
                                       </div>

                                       {p.canal && (
                                         <div className="mb-1.5">
                                           <span className="inline-block bg-blue-950/70 border border-blue-800/70 text-blue-300 font-black text-[7px] uppercase tracking-wider px-1 py-px rounded">📺 {p.canal}</span>
                                         </div>
                                       )}

                                       <div className="flex justify-between items-center mt-auto pt-1.5 border-t border-slate-800/30">
                                         <span className="text-[8px] font-bold uppercase text-slate-500">Elección: <span className="text-white font-black">{pronostico ? pronostico.eleccion_usuario : 'N/A'}</span></span>
                                         
                                         {estado === 'acierto_exacto' && <span className="text-[9px] font-black text-green-400 uppercase tracking-widest">{quinielaActiva.modalidad === 'marcador_exacto' ? '+3 Pts' : '+1 Pts'}</span>}
                                         {estado === 'acierto_lev' && <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest">+1 Pts</span>}
                                         {estado === 'fallo' && <span className="text-[9px] font-black text-red-500 uppercase tracking-widest">Fallo</span>}
                                       </div>
                                       
                                     </div>
                                   )
                                 })}
                               </div>
                             </td>
                           </tr>
                         )}
                       </Fragment>
                     )
                   })}
                 </tbody>
               </table>
               {quinielaActiva.ranking.length === 0 && (
                 <div className="p-6 text-center text-slate-500 text-[10px] font-bold uppercase tracking-widest italic">Aún no hay boletos para esta jornada.</div>
               )}
               {rankingFiltrado.length === 0 && busqueda !== '' && (
                 <div className="p-6 text-center text-slate-500 text-[10px] font-bold uppercase tracking-widest italic border-t border-slate-800/40">
                   No se encontró a "{busqueda}"
                 </div>
               )}
             </div>
           </div>
        )}
      </section>

      {historial.length > 0 && (
        <section className="pt-6 border-t border-slate-800">
          <h3 className="text-lg font-black text-slate-400 mb-4 uppercase tracking-widest flex items-center gap-2">
            <span>📜</span> Salón de la Fama <span className="text-[9px] font-normal tracking-normal ml-1 opacity-60">(Terminadas)</span>
          </h3>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {historial.map(quiniela => {
              const esHistorialPromo = quiniela.tipo_premiacion?.toLowerCase().includes('promo');
              const estaExpandida = quinielaExpandidaId === quiniela.id;
              const esSorteo = quiniela.modalidad === 'sorteo';
              
              // Aplicamos también las reglas de desempate justas al Salón de la Fama
              const rankingHistorialProcesado = aplicarReglasRanking(quiniela.ranking, false, esSorteo, quiniela.tipo_premiacion);
              const jugadoresAMostrar = estaExpandida ? rankingHistorialProcesado : rankingHistorialProcesado.slice(0, 5);

              return (
                <div
                  key={quiniela.id}
                  className={`bg-slate-900 border rounded-xl p-3 md:p-4 shadow-lg relative overflow-hidden flex flex-col transition-all duration-300 ${estaExpandida ? 'border-amber-500/50 sm:col-span-2 shadow-[0_0_15px_rgba(245,158,11,0.1)]' : 'border-slate-800'}`}
                >
                  <div className="flex justify-between items-start mb-3 border-b border-slate-800 pb-2">
                    <div>
                      <h4 className={`font-black text-[10px] md:text-xs uppercase italic flex items-center gap-1 ${estaExpandida ? 'text-amber-400' : 'text-white'}`}>
                        {esSorteo ? '🎲' : '⚽'} {quiniela.nombre_jornada}
                      </h4>
                      {!esSorteo && <span className="text-[8px] md:text-[9px] text-slate-500 font-bold uppercase mt-0.5 block">Goles Reales: <span className="text-slate-300">{quiniela.goles_totales_real}</span></span>}
                    </div>
                    <div className="text-right">
                      <span className="block text-[8px] md:text-[9px] text-amber-500 font-bold uppercase tracking-widest">Premio</span>
                      {esHistorialPromo ? (
                        <span className="text-[10px] md:text-xs font-black text-amber-400 drop-shadow-md uppercase block mt-0.5">
                          {quiniela.tipo_premiacion === 'promo_top2' ? '1 BOLETO (1º Y 2º)' : '1 BOLETO (1º)'}
                        </span>
                      ) : (
                        <span className="text-sm md:text-base font-black text-amber-400 drop-shadow-md">
                          ${quiniela.premioPesos.toFixed(0)} <span className="text-[9px]">MXN</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 flex-grow">
                    {jugadoresAMostrar.map((jugador: any) => (
                      <div key={jugador.id} className={`flex flex-col p-1.5 md:p-2 rounded-lg border transition-colors ${jugador.estaEliminado ? 'bg-slate-950 border-red-900/30 opacity-60' : 'bg-slate-950/50 border-slate-800/50'}`}>
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-2">
                            <span className="flex justify-center items-center text-sm w-4 md:w-5 text-center">
                              {jugador.posicion === 1 && !jugador.estaEliminado ? '🥇' :
                               jugador.posicion === 2 && !jugador.estaEliminado ? '🥈' :
                               jugador.posicion === 3 && !jugador.estaEliminado ? '🥉' :
                               <span className="text-[9px] font-black text-slate-500 bg-slate-900 border border-slate-700 px-1.5 rounded">{jugador.posicion}</span>}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <img 
                                src={getAvatarUrl(jugador.nombre, jugador.avatar_url)} 
                                alt={jugador.nombre} 
                                onClick={(e) => { e.stopPropagation(); const idR = obtenerIdReceptorReal(jugador); if(idR) setPerfilPublicoAbierto(idR); }}
                                className="w-4 h-4 md:w-5 md:h-5 rounded-full object-cover border border-slate-700 bg-slate-900 cursor-pointer hover:border-amber-400 transition-colors" 
                              />
                              <span 
                                onClick={(e) => { e.stopPropagation(); const idR = obtenerIdReceptorReal(jugador); if(idR) setPerfilPublicoAbierto(idR); }}
                                className={`font-black uppercase text-[9px] md:text-[10px] truncate cursor-pointer transition-colors hover:text-amber-400 ${estaExpandida ? 'w-[120px] sm:w-auto' : 'w-[80px] sm:w-[100px]'} ${jugador.posicion === 1 && !jugador.estaEliminado ? 'text-amber-400' : jugador.estaEliminado ? 'text-slate-500 line-through' : 'text-slate-300'}`}
                              >
                                {jugador.nombre}
                              </span>
                              <IconosInsignias resultado={insigniasPorUsuario.get(jugador.usuario_id)} />
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-2 text-[8px] md:text-[9px] font-bold text-slate-500">
                            {esSorteo ? (
                               jugador.equipoAsignado ? (
                                  <span className={`uppercase truncate max-w-[70px] ${jugador.estaEliminado ? 'text-red-500 line-through' : 'text-amber-400'}`}>{jugador.equipoAsignado.nombre}</span>
                               ) : null
                            ) : (
                               <>
                                 {!estaExpandida && <span title="Goles Predichos" className="hidden xs:inline-block">G:{jugador.prediccionGoles}</span>}
                                 <span className="bg-slate-800 text-green-400 px-1.5 py-0.5 rounded border border-slate-700 w-9 md:w-10 text-center shadow-inner">
                                   {jugador.puntos}
                                 </span>
                               </>
                            )}
                          </div>
                        </div>

                        {jugador.lugar_compartido && (
                          <span className="text-[8px] font-black uppercase tracking-widest text-sky-400 mt-1">
                            🤝 Lugar compartido{jugador.premio_repartido ? ' · Premio repartido' : ''}
                          </span>
                        )}

                        {!esSorteo && estaExpandida && (
                          <div className="flex justify-between items-center border-t border-slate-800/50 pt-2 mt-2">
                            <div className="flex gap-0.5 md:gap-1 flex-wrap">
                              {quiniela.partidos.map((p: any, i: number) => {
                                const pronostico = jugador.pronosticos.find((pr: any) => pr.partido_id === p.id)
                                const estado = jugador.aciertos[p.id]
                                
                                let bgClass = "bg-slate-950 border-slate-800 text-slate-600"
                                if (estado === 'acierto_exacto') bgClass = "bg-green-600 border-green-500 text-white"
                                if (estado === 'acierto_lev') bgClass = "bg-amber-500 border-amber-400 text-slate-900"
                                if (estado === 'fallo') bgClass = "bg-red-950/40 border-red-900 text-red-500"
                                
                                return (
                                  <div key={p.id} className={`w-4 h-4 md:w-5 md:h-5 flex items-center justify-center rounded text-[7px] md:text-[9px] font-black border ${bgClass}`} title={`Partido ${i+1}`}>
                                    {pronostico ? pronostico.eleccion_usuario : '-'}
                                  </div>
                                )
                              })}
                            </div>
                            <div className="text-[8px] md:text-[9px] text-slate-400 font-bold uppercase text-right leading-tight ml-2 shrink-0">
                              Dif. Goles: <span className="text-amber-500 font-black ml-0.5">{jugador.golesDiff === 999 ? '-' : jugador.golesDiff}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    onClick={() => toggleExpandirHistorial(quiniela.id)}
                    className="mt-3 pt-2 text-[9px] md:text-[10px] text-slate-400 hover:text-amber-400 font-bold uppercase tracking-widest transition-colors border-t border-slate-800/50 w-full text-center flex items-center justify-center gap-1"
                  >
                    {estaExpandida ? (
                      <>Ocultar Detalles <span className="text-xs">🔼</span></>
                    ) : (
                      <>Ver Listado completo ({quiniela.ranking.length}) <span className="text-xs">🔽</span></>
                    )}
                  </button>

                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}