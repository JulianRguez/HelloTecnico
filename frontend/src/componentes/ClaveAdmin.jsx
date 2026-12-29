import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { api } from "../utils/clientesApi";

/*
  Pide la clave especial de administrador antes de abrir
  Reportes o Suspensión por Core. La clave solo queda en memoria
  mientras el módulo esté abierto; no se guarda en el navegador.
*/
function ClaveAdmin({ titulo, onAceptar, onCerrar }) {
  const [clave, setClave] = useState("");
  const [error, setError] = useState("");
  const [verificando, setVerificando] = useState(false);

  const verificar = async (e) => {
    e.preventDefault();
    if (!clave.trim()) return setError("Escriba la clave");

    try {
      setVerificando(true);
      setError("");
      await api("/verificar", { method: "POST", body: { clave: clave.trim() }, base: "reportes" });
      onAceptar(clave.trim());
    } catch (err) {
      setError(err.message);
      setClave("");
    } finally {
      setVerificando(false);
    }
  };

  return (
    <form className="clave-admin" onSubmit={verificar}>
      <LockKeyhole size={34} className="clave-admin-icono" />
      <h2>{titulo}</h2>
      <p>Ingrese la clave de administrador</p>

      <input
        type="password"
        value={clave}
        onChange={(e) => {
          setClave(e.target.value);
          setError("");
        }}
        autoFocus
        autoComplete="off"
      />

      {error && <div className="clientes-error">{error}</div>}

      <div className="cf-botones">
        {onCerrar && (
          <button type="button" className="boton-secundario" onClick={onCerrar} disabled={verificando}>
            Cancelar
          </button>
        )}
        <button type="submit" className="boton-primario" disabled={verificando}>
          {verificando ? "Verificando..." : "Entrar"}
        </button>
      </div>
    </form>
  );
}

export default ClaveAdmin;
