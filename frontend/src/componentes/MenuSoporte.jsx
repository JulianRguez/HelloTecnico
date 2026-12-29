import { NavLink, useNavigate } from "react-router-dom";
import { Users, ClipboardList, Wallet, BarChart3, Ban, LogOut, Send } from "lucide-react";
import useInactividad from "../hooks/useInactividad";
import useAlerta from "../hooks/useAlerta";
import { useEffect } from "react";
import { api, pesos, refrescarCaja, usuarioActual } from "../utils/clientesApi";
import "./MenuSoporte.css";

/*
  Menú de Soporte, igual en todas sus pantallas:
  Clientes · Tareas · Facturas · Caja Diaria · Reportes · Suspensión
  Cada botón cambia la pantalla (no abre ventanas encima).
  "extra" = botones propios de la pantalla (ej: Nuevo cliente).
  También cierra la sesión tras 30 minutos sin uso, y al final
  está "Salir" (avisa si el usuario tiene una caja a su nombre).
*/

const OPCIONES = [
  { ruta: "/clientes", texto: "Clientes", Icono: Users },
  { ruta: "/soporte", texto: "Tareas", Icono: ClipboardList },
  { ruta: "/facturas", texto: "Facturas", Icono: Send },
  { ruta: "/caja", texto: "Caja Diaria", Icono: Wallet },
  { ruta: "/reportes", texto: "Reportes", Icono: BarChart3 },
  { ruta: "/suspension", texto: "Suspensión", Icono: Ban },
];

function MenuSoporte({ titulo, extra }) {
  const usuario = usuarioActual();
  const navigate = useNavigate();
  const { alerta, confirmar } = useAlerta();

  // Deja guardado si el usuario tiene caja (lo usa "Pagó" sin esperar)
  useEffect(() => {
    refrescarCaja().catch(() => {});
  }, []);

  const salir = async () => {
    let texto = "";
    try {
      const datos = await api(`/?usuario=${encodeURIComponent(usuario?.nombre || "")}`, { base: "cajas" });
      if (datos.miCaja) {
        texto =
          `Tiene la ${datos.miCaja.nombre} con ${pesos(datos.miCaja.saldo)}. ` +
          "Al salir, la caja sigue a su nombre; si no va a volver, ciérrela primero en Caja Diaria.";
      }
    } catch {
      // Sin conexión: se pregunta igual
    }

    if (!(await confirmar({ titulo: "¿Cerrar sesión?", texto, textoAceptar: "Salir" }))) return;
    sessionStorage.removeItem("usuario");
    navigate("/", { replace: true });
  };

  useInactividad(30, () => {
    sessionStorage.removeItem("usuario");
    navigate("/", { replace: true });
  });

  return (
    <header className="menu-soporte">
      <div>
        <h1>{titulo}</h1>
        <p>Bienvenido, {usuario?.nombre}</p>
      </div>

      <nav className="menu-soporte-botones">
        {OPCIONES.map(({ ruta, texto, Icono }) => (
          <NavLink key={ruta} to={ruta} className={({ isActive }) => `menu-boton ${isActive ? "activo" : ""}`}>
            <Icono size={16} /> {texto}
          </NavLink>
        ))}
        {extra}
        <button type="button" className="menu-boton menu-salir" onClick={salir}>
          <LogOut size={16} /> Salir
        </button>
      </nav>
      {alerta}
    </header>
  );
}

export default MenuSoporte;
