import { useState } from "react";
import "./Alerta.css";

/*
  Al marcar como Realizado una Instalación desde Tareas, Soporte elige
  desde cuándo factura el servicio:
  - Facturar desde hoy (por defecto)
  - Instalado el: una fecha igual o anterior a hoy (el servidor valida
    que no sea futura ni anterior al día en que se creó la tarea)
  onConfirmar(fecha | null) devuelve el mensaje de error o null.
*/
export default function FechaInstalacionModal({ tarea, onConfirmar, onCerrar }) {
  const [modo, setModo] = useState("hoy");
  const [fecha, setFecha] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const confirmar = async () => {
    if (modo === "fecha" && !fecha) return setError("Escriba la fecha de instalación");
    setGuardando(true);
    const mensaje = await onConfirmar(modo === "fecha" ? fecha : null);
    setGuardando(false);
    if (mensaje) setError(mensaje);
  };

  return (
    <div className="alerta-overlay" onClick={onCerrar}>
      <div className="alerta-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="alerta-header">
          <h3 className="alerta-title">Instalación realizada</h3>
        </div>
        <p className="alerta-text">
          {tarea.cliente}: ¿desde cuándo factura el servicio?
        </p>

        <div className="fecha-instalacion-opciones">
          <label>
            <input type="radio" checked={modo === "hoy"} onChange={() => setModo("hoy")} /> Facturar desde hoy
          </label>
          <label>
            <input type="radio" checked={modo === "fecha"} onChange={() => setModo("fecha")} /> Instalado el
            <input
              type="date"
              value={fecha}
              onChange={(e) => {
                setFecha(e.target.value);
                setModo("fecha");
                setError("");
              }}
            />
          </label>
        </div>

        {error && <p className="fecha-instalacion-error">{error}</p>}

        <div className="alerta-actions">
          <button type="button" className="alerta-btn alerta-btn-sec" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="button" className="alerta-btn" onClick={confirmar} disabled={guardando}>
            Marcar Realizado
          </button>
        </div>
      </div>
    </div>
  );
}
