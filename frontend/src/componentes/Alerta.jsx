// src/componentes/Alerta.jsx
import { BellRing } from "lucide-react";
import "./Alerta.css";

export default function Alerta({
  visible,
  titulo,
  texto,
  onClose,
  onCancel,
  textoAceptar = "Aceptar",
  textoCancelar = "Cancelar",
}) {
  if (!visible) return null;

  return (
    <div className="alerta-overlay" onClick={onCancel || onClose}>
      <div
        className="alerta-modal"
        role="alertdialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="alerta-header">
          <BellRing size={22} className="alerta-icon" />
          <h3 className="alerta-title">{titulo}</h3>
        </div>

        <p className="alerta-text">{texto}</p>

        <div className="alerta-actions">
          {onCancel && (
            <button
              type="button"
              className="alerta-btn alerta-btn-sec"
              onClick={onCancel}
            >
              {textoCancelar}
            </button>
          )}
          <button type="button" className="alerta-btn" onClick={onClose} autoFocus>
            {textoAceptar}
          </button>
        </div>
      </div>
    </div>
  );
}
