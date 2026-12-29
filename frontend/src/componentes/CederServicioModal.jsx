import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api } from "../utils/clientesApi";
import { errorDocumento, formatoDocumento, limpiarDocumento } from "../utils/documento";

/*
  ============================================================
  CEDER SERVICIO (traspaso a otro titular)
  ------------------------------------------------------------
  - Cliente existente: se escribe el nombre tal cual está registrado
    y se busca en la base de datos.
  - Cliente nuevo: nombre y teléfonos con las mismas reglas que al
    crear un cliente.
  Si el servicio debe, se avisa que la deuda pasa al nuevo titular.
  ============================================================
*/

const NUEVO_VACIO = { tipo: "Persona", first_name: "", last_name: "", company_name: "", documento: "", phones: "" };

// Mismas reglas que al crear un cliente
const validarNuevo = (n) => {
  if (n.tipo === "Empresa") {
    if (!n.company_name.trim()) return "Escriba el nombre de la empresa";
  } else {
    if (!n.first_name.trim() || !n.last_name.trim()) return "Escriba nombre y apellido";
    if (/\d/.test(n.first_name + n.last_name)) return "El nombre y el apellido no pueden tener números";
  }
  const errorDoc = errorDocumento(n.documento);
  if (errorDoc) return errorDoc;
  const telefonos = n.phones.split(/[,;/]+/).map((t) => t.replace(/\D/g, "")).filter(Boolean);
  if (telefonos.some((t) => t.length < 7 || t.length > 10)) return "Cada teléfono debe tener entre 7 y 10 dígitos";
  return "";
};

function CederServicioModal({ cliente, servicio, autor, confirmar, onHecho, onCerrar }) {
  const [modo, setModo] = useState("existente"); // existente | nuevo
  const [nombre, setNombre] = useState("");
  const [encontrados, setEncontrados] = useState(null); // null = sin buscar
  const [destinoId, setDestinoId] = useState("");
  const [nuevo, setNuevo] = useState(NUEVO_VACIO);
  const [error, setError] = useState("");
  const [trabajando, setTrabajando] = useState(false);

  // Busca el cliente con el nombre exacto (espera a que deje de escribir)
  useEffect(() => {
    setDestinoId("");
    if (modo !== "existente" || nombre.trim().length < 3) {
      setEncontrados(null);
      return undefined;
    }

    const espera = setTimeout(async () => {
      try {
        const lista = (await api(`/por-nombre?nombre=${encodeURIComponent(nombre)}`)).filter(
          (c) => c._id !== cliente._id,
        );
        setEncontrados(lista);
        if (lista.length === 1) setDestinoId(lista[0]._id);
      } catch (err) {
        setError(err.message);
      }
    }, 400);

    return () => clearTimeout(espera);
  }, [nombre, modo, cliente._id]);

  const errorNuevo = modo === "nuevo" ? validarNuevo(nuevo) : "";
  const listo = modo === "existente" ? Boolean(destinoId) : !errorNuevo;

  const cambiarNuevo = (e) => {
    const { name, value } = e.target;
    setNuevo({ ...nuevo, [name]: name === "documento" ? limpiarDocumento(value).slice(0, 12) : value });
  };

  const realizar = async () => {
    setError("");

    const cuerpo = {
      autor,
      ...(modo === "existente"
        ? { destinoId }
        : {
            nuevo: {
              first_name: nuevo.tipo === "Empresa" ? "" : nuevo.first_name,
              last_name: nuevo.tipo === "Empresa" ? "" : nuevo.last_name,
              company_name: nuevo.tipo === "Empresa" ? nuevo.company_name : "",
              documento: nuevo.documento,
              phones: nuevo.phones,
            },
          }),
    };

    const enviar = (extra = {}) =>
      api(`/${cliente._id}/servicios/${servicio._id}/ceder`, { method: "POST", body: { ...cuerpo, ...extra } });

    try {
      setTrabajando(true);
      let respuesta;

      try {
        respuesta = await enviar();
      } catch (err) {
        // El servicio debe: la deuda pasa al nuevo titular, se confirma
        if (err.estado !== 409 || !err.datos?.requiereConfirmacion) throw err;
        const acepta = await confirmar({
          titulo: "El servicio tiene deuda",
          texto: err.datos.mensaje,
          textoAceptar: "Realizar traspaso",
        });
        if (!acepta) return;
        respuesta = await enviar({ confirmarDeuda: true });
      }

      onHecho(respuesta);
    } catch (err) {
      setError(err.message);
    } finally {
      setTrabajando(false);
    }
  };

  return (
    <div className="cl-modal">
      <div className="cl-modal-contenido ceder-servicio">
        <header className="caja-encabezado">
          <h2>Ceder servicio · {servicio.service}</h2>
          <button type="button" className="boton-icono" onClick={onCerrar} title="Cerrar">
            <X size={20} />
          </button>
        </header>

        <label className="cf-campo">
          <span>El servicio pertenece a</span>
          <input value={cliente.name} disabled />
        </label>

        <div className="cf-campo">
          <span>Cederá a</span>
          <div className="ceder-opciones">
            <label>
              <input type="radio" checked={modo === "existente"} onChange={() => setModo("existente")} />
              Cliente existente
            </label>
            <label>
              <input type="radio" checked={modo === "nuevo"} onChange={() => setModo("nuevo")} />
              Cliente nuevo
            </label>
          </div>
        </div>

        {modo === "existente" && (
          <>
            <p className="pago-info">Ingrese el nombre tal cual está registrado.</p>
            <input
              className="ceder-buscar"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombre completo del cliente"
              autoFocus
            />

            {encontrados?.length === 0 && <p className="ceder-nada">No hay un cliente registrado con ese nombre.</p>}

            {encontrados?.length > 0 && (
              <ul className="ceder-encontrados">
                {encontrados.map((c) => (
                  <li key={c._id}>
                    <label>
                      <input type="radio" checked={destinoId === c._id} onChange={() => setDestinoId(c._id)} />
                      <b>{c.name}</b>
                      {c.documento && <span>NUIP/NIT {formatoDocumento(c.documento)}</span>}
                      <span>{c.phones.join(", ") || "sin teléfono"}</span>
                      <span>{c.servicios.length ? c.servicios.join(" · ") : "sin servicios"}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {modo === "nuevo" && (
          <>
            <div className="ceder-opciones">
              {["Persona", "Empresa"].map((t) => (
                <label key={t}>
                  <input type="radio" name="tipo" value={t} checked={nuevo.tipo === t} onChange={cambiarNuevo} />
                  {t}
                </label>
              ))}
            </div>
            <div className="cf-grilla">
              {nuevo.tipo === "Persona" ? (
                <>
                  <label className="cf-campo">
                    <span>Nombre *</span>
                    <input name="first_name" value={nuevo.first_name} onChange={cambiarNuevo} maxLength={32} />
                  </label>
                  <label className="cf-campo">
                    <span>Apellido *</span>
                    <input name="last_name" value={nuevo.last_name} onChange={cambiarNuevo} maxLength={32} />
                  </label>
                </>
              ) : (
                <label className="cf-campo cf-ancho">
                  <span>Empresa *</span>
                  <input name="company_name" value={nuevo.company_name} onChange={cambiarNuevo} maxLength={32} />
                </label>
              )}
              <label className="cf-campo">
                <span>{nuevo.tipo === "Empresa" ? "NIT *" : "NUIP (cédula) *"}</span>
                <input name="documento" value={nuevo.documento} onChange={cambiarNuevo} inputMode="numeric" maxLength={12} placeholder="Solo números, 7 a 12" />
              </label>
              <label className="cf-campo cf-ancho">
                <span>Teléfonos (separados por coma)</span>
                <input name="phones" value={nuevo.phones} onChange={cambiarNuevo} placeholder="3005006500, 6046503457" />
              </label>
            </div>
            {errorNuevo && (nuevo.first_name || nuevo.last_name || nuevo.company_name || nuevo.documento || nuevo.phones) && (
              <p className="ceder-nada">{errorNuevo}</p>
            )}
          </>
        )}

        {error && <div className="clientes-error">{error}</div>}

        <div className="cf-botones">
          <button type="button" className="boton-secundario" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="button" className="boton-primario" onClick={realizar} disabled={!listo || trabajando}>
            {trabajando ? "Realizando..." : "Realizar traspaso"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default CederServicioModal;
