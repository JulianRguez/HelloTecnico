import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import MenuSoporte from "./MenuSoporte";
import CajaDiaria from "./CajaDiaria";
import HerramientasCaja from "./HerramientasCaja";
import Reportes from "./Reportes";
import Cores from "./Cores";
import ClaveAdmin from "./ClaveAdmin";
import EnvioFacturas from "./EnvioFacturas";
import useAlerta from "../hooks/useAlerta";
import { usuarioActual } from "../utils/clientesApi";
import "./Clientes.css";

/*
  Pantallas de Soporte que antes eran ventanas encima de Clientes:
  Caja Diaria, Reportes y Suspensión. Ahora reemplazan la pantalla,
  igual que Clientes y Tareas.
  Reportes y Suspensión piden la clave de administrador cada vez que
  se entra (la clave solo queda en memoria mientras se está ahí).
*/

const soloSoporte = () => usuarioActual()?.perfil === "Soporte";

function Pagina({ titulo, children }) {
  if (usuarioActual()?.perfil === "Tecnico") return <Navigate to="/tecnico" replace />;
  if (!soloSoporte()) return <Navigate to="/" replace />;

  return (
    <main className="pagina-soporte clientes">
      <MenuSoporte titulo={titulo} />
      {children}
    </main>
  );
}

export function CajaPagina() {
  return (
    <Pagina titulo="Caja Diaria">
      <div className="caja-pagina">
        <section className="pagina-panel angosta">
          <CajaDiaria />
        </section>

        {/* Calculadora y conteo de billetes, a la derecha */}
        <HerramientasCaja />
      </div>
    </Pagina>
  );
}

export function ReportesPagina() {
  const navigate = useNavigate();
  const [clave, setClave] = useState(null);

  return (
    <Pagina titulo="Reportes">
      {!clave ? (
        <section className="pagina-panel clave">
          <ClaveAdmin titulo="Reportes" onAceptar={setClave} />
        </section>
      ) : (
        <section className="pagina-panel">
          <Reportes clave={clave} onAbrirCliente={(id) => navigate("/clientes", { state: { abrir: id } })} />
        </section>
      )}
    </Pagina>
  );
}

export function FacturasPagina() {
  return (
    <Pagina titulo="Enviar facturas">
      <section className="pagina-panel angosta">
        <EnvioFacturas />
      </section>
    </Pagina>
  );
}

export function SuspensionPagina() {
  const [clave, setClave] = useState(null);
  const { alerta, confirmar, avisar } = useAlerta();

  return (
    <Pagina titulo="Suspensión">
      {!clave ? (
        <section className="pagina-panel clave">
          <ClaveAdmin titulo="Suspensión" onAceptar={setClave} />
        </section>
      ) : (
        <section className="pagina-panel angosta">
          <Cores clave={clave} onCambio={() => {}} confirmar={confirmar} avisar={avisar} />
        </section>
      )}
      {alerta}
    </Pagina>
  );
}
