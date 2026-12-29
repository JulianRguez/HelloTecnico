import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Inicio from "./componentes/Inicio";
import Tecnico from "./componentes/Tecnico";
import Soporte from "./componentes/Soporte";
import Clientes from "./componentes/Clientes";
import SolicitudesIp from "./componentes/SolicitudesIp";
import { CajaPagina, FacturasPagina, ReportesPagina, SuspensionPagina } from "./componentes/PaginasSoporte";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Inicio />} />

        <Route path="/tecnico" element={<Tecnico />} />

        <Route path="/soporte" element={<Soporte />} />

        <Route path="/clientes" element={<Clientes />} />

        {/* Pantallas de Soporte que comparten el menú */}
        <Route path="/caja" element={<CajaPagina />} />
        <Route path="/reportes" element={<ReportesPagina />} />
        <Route path="/suspension" element={<SuspensionPagina />} />
        <Route path="/facturas" element={<FacturasPagina />} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {/* Pedir IP: modal obligatorio para Soporte en cualquier pantalla */}
      <SolicitudesIp />
    </BrowserRouter>
  );
}

export default App;
