import { useEffect, useState } from "react";
import { calcularVence } from "../utils/fecha";
import { api, usuarioActual } from "../utils/clientesApi";
import { cambioNombrePermitido, MENSAJE_NOMBRE, nombreDe } from "../utils/nombre";
import { formatearPlan } from "../utils/plan";
import { errorDocumento, limpiarDocumento } from "../utils/documento";
import {
  ANTENAS,
  CLAVES_ANTENA,
  CLAVES_ROUTER,
  OTRO,
  PUERTO_ROUTER,
  conGuardado,
  oPrimero,
  routersDe,
} from "../utils/equipos";

/*
  Formulario de clientes. Tres modos:
  - "nuevo":    datos generales + primer servicio
  - "general":  editar datos generales
  - "servicio": agregar (servicio = null) o editar un servicio
*/

const SERVICIO_VACIO = {
  service: "",
  service_individual_price: "",
  service_tax_name: "",
  service_tax_rate_1: 0,
  note: "",
  city: "",
  country: "Colombia",
  router: "",
  mac: "",
  ip: "",
  puerto: "",
  contrasena: "",
  nodo_nap: "",
  core: "",
  zona: "",
  tipo_de_conexion: "",
  factura_electronica: false,
  antena_ref: "",
  antena_ip: "",
  antena_mac: "",
  antena_puerto: "",
  antena_contrasena: "",
  sin_puerto: false,
  antena_sin_puerto: false,
};

const ANTENA_VACIA = {
  antena_ref: "",
  antena_ip: "",
  antena_mac: "",
  antena_puerto: "",
  antena_contrasena: "",
  antena_sin_puerto: false,
};

const hoyTexto = () => {
  const ahora = new Date();
  ahora.setMinutes(ahora.getMinutes() - ahora.getTimezoneOffset());
  return ahora.toISOString().slice(0, 10);
};

// Puerto aún no definido (servicio nuevo, todavía no se sabe qué equipo se instala)
const PUERTO_SIN_DEFINIR = "__sin_definir";

/*
  sinEquipo: servicio nuevo. Marca, puerto y contraseñas del router y de la
  antena empiezan vacíos ("Sin definir"); solo son obligatorios si se marca
  "Ya está instalado".
*/
const deServidor = (servicio, sinEquipo = false) => {
  const resultado = { ...SERVICIO_VACIO };
  for (const campo of Object.keys(SERVICIO_VACIO)) {
    const valor = servicio?.[campo];
    resultado[campo] = valor === null || valor === undefined ? SERVICIO_VACIO[campo] : valor;
  }
  if (sinEquipo) return resultado;

  // Equipos: listas con la primera opción por defecto; sin puerto = "Sin Puerto"
  resultado.router = oPrimero(resultado.router, routersDe(resultado.tipo_de_conexion));
  resultado.contrasena = oPrimero(resultado.contrasena, CLAVES_ROUTER);
  resultado.antena_ref = oPrimero(resultado.antena_ref, ANTENAS);
  resultado.antena_contrasena = oPrimero(resultado.antena_contrasena, CLAVES_ANTENA);
  if (resultado.puerto === "") resultado.sin_puerto = true;
  return resultado;
};

function Campo({ etiqueta, children, ancho }) {
  return (
    <label className={`cf-campo ${ancho ? "cf-ancho" : ""}`}>
      <span>{etiqueta}</span>
      {children}
    </label>
  );
}

// Agrega el valor actual a la lista si no está (servicios guardados antes del catálogo)
const conActual = (lista, actual) => (actual && !lista.includes(actual) ? [actual, ...lista] : lista);

function ClienteFormulario({ modo, cliente, servicio, red, onGuardado, onCerrar, confirmar }) {
  const usuario = usuarioActual();
  const editandoServicio = modo === "servicio" && servicio;

  const [general, setGeneral] = useState(() => ({
    tipo: cliente?.company_name ? "Empresa" : "Persona",
    first_name: cliente?.first_name || "",
    last_name: cliente?.last_name || "",
    company_name: cliente?.company_name || "",
    documento: cliente?.documento || "",
    phones: (cliente?.phones || []).join(", "),
  }));

  const sinEquipo = modo === "nuevo" || (modo === "servicio" && !servicio);
  const [datosServicio, setDatosServicio] = useState(() => deServidor(servicio, sinEquipo));
  const [instalado, setInstalado] = useState(false);
  const [instaladoDesde, setInstaladoDesde] = useState(hoyTexto());
  const [costoInstalacion, setCostoInstalacion] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Contraseñas escritas a mano ("Otro", máx. 10 caracteres)
  const [claveOtra, setClaveOtra] = useState({ contrasena: false, antena_contrasena: false });

  const verGeneral = modo === "nuevo" || modo === "general";
  const verServicio = modo === "nuevo" || modo === "servicio";
  const verInstalacion = modo === "nuevo" || (modo === "servicio" && !servicio);
  // Servicio nuevo pendiente de instalación: solo dirección y municipio
  const pendienteNuevo = verInstalacion && !instalado;

  /*
    "Ya está instalado": al elegir Core y Nodo se sugieren las IP libres de esa
    interface (la más baja de .3 a .250; con antena, dos). "Otra..." deja escribirla.
  */
  const sugerirIp = verInstalacion && instalado && datosServicio.core && datosServicio.nodo_nap;
  const [libres, setLibres] = useState(null);
  const [ipManual, setIpManual] = useState({ ip: false, antena_ip: false });

  useEffect(() => {
    if (!sugerirIp) return setLibres(null);
    let vigente = true;
    const q = new URLSearchParams({ core: datosServicio.core, interfaz: datosServicio.nodo_nap });
    api(`/ips-libres?${q}`, { base: "puente" })
      .then((r) => {
        if (!vigente) return;
        setLibres(r);
        setIpManual({ ip: false, antena_ip: false });
        const lista = r.libres || [];
        setDatosServicio((d) => ({ ...d, ip: lista[0] || "", antena_ip: lista[1] || "" }));
      })
      .catch((err) => vigente && setLibres({ error: err.message, libres: [] }));
    return () => {
      vigente = false;
    };
  }, [sugerirIp, datosServicio.core, datosServicio.nodo_nap]);

  const selectorIp = (nombre, placeholder) => {
    const otra = nombre === "ip" ? datosServicio.antena_ip : datosServicio.ip;
    const opciones = (libres?.libres || []).filter((x) => x !== otra || x === datosServicio[nombre]);
    if (!sugerirIp || !libres || !opciones.length || ipManual[nombre]) {
      return (
        <>
          <input name={nombre} value={datosServicio[nombre]} onChange={cambiarServicio} placeholder={placeholder} />
          {sugerirIp && opciones.length > 0 && (
            <button type="button" className="datos-red-link" onClick={() => setIpManual((m) => ({ ...m, [nombre]: false }))}>
              Volver a la lista
            </button>
          )}
        </>
      );
    }
    return (
      <select
        value={datosServicio[nombre]}
        onChange={(e) => {
          const manual = e.target.value === OTRO;
          setIpManual((m) => ({ ...m, [nombre]: manual }));
          setDatosServicio((d) => ({ ...d, [nombre]: manual ? "" : e.target.value }));
        }}
      >
        {opciones.map((ip, i) => (
          <option key={ip} value={ip}>
            {ip}
            {i === 0 ? " (sugerida)" : ""}
          </option>
        ))}
        <option value={OTRO}>Otra...</option>
      </select>
    );
  };

  const cambiarGeneral = (e) => {
    const { name, value } = e.target;
    // NUIP / NIT: solo dígitos
    const valor = name === "documento" ? limpiarDocumento(value).slice(0, 12) : value;
    // El aviso sale en el mismo campo al intentar guardar
    if (name === "documento") e.target.setCustomValidity(valor ? errorDocumento(valor) : "");
    setGeneral((actual) => ({ ...actual, [name]: valor }));
  };

  const cambiarServicio = (e) => {
    const { name, value, type, checked } = e.target;

    setDatosServicio((actual) => {
      const nuevo = { ...actual, [name]: type === "checkbox" ? checked : value };

      // IVA -> 19 % automáticamente
      if (name === "service_tax_name") {
        nuevo.service_tax_rate_1 = value.toUpperCase() === "IVA" ? 19 : 0;
      }

      // Listas encadenadas: Municipio → Core → Nodo → Zona (forzada)
      if (name === "city" && !(red?.cores[value] || []).includes(nuevo.core)) {
        nuevo.core = "";
        nuevo.nodo_nap = "";
        nuevo.zona = "";
      }

      if (name === "core") {
        nuevo.nodo_nap = "";
        nuevo.zona = "";
      }

      if (name === "nodo_nap") {
        nuevo.zona = (red?.nodos[nuevo.core] || []).find((n) => n.nodo === value)?.zona || "";
      }

      // UTP / ANTENA usan la lista de routers UTP; FIBRA la suya
      if (name === "tipo_de_conexion" && nuevo.router && !routersDe(value).includes(nuevo.router)) {
        nuevo.router = sinEquipo ? "" : routersDe(value)[0];
      }

      return nuevo;
    });
  };

  // Puerto del router: "Sin definir" (nuevo), "Sin Puerto" (vacío) o 2451
  const cambiarPuerto = (e) => {
    const { value } = e.target;
    if (value === PUERTO_SIN_DEFINIR) {
      return setDatosServicio((actual) => ({ ...actual, puerto: "", sin_puerto: false }));
    }
    setDatosServicio((actual) => ({ ...actual, puerto: value, sin_puerto: value === "" }));
  };
  const valorPuerto =
    sinEquipo && !datosServicio.sin_puerto && datosServicio.puerto === ""
      ? PUERTO_SIN_DEFINIR
      : datosServicio.sin_puerto || datosServicio.puerto === ""
        ? ""
        : String(datosServicio.puerto);

  // Contraseña: lista + "Otro" (vacía el campo y deja escribir)
  const elegirClave = (nombre) => (e) => {
    const { value } = e.target;
    const esOtro = value === OTRO;
    setClaveOtra((actual) => ({ ...actual, [nombre]: esOtro }));
    setDatosServicio((actual) => ({ ...actual, [nombre]: esOtro ? "" : value }));
  };

  const listaClave = (nombre, opciones) => (
    <>
      <Campo etiqueta="Contraseña">
        <select value={claveOtra[nombre] ? OTRO : datosServicio[nombre]} onChange={elegirClave(nombre)}>
          {sinEquipo && <option value="">Sin definir</option>}
          {conGuardado(opciones, claveOtra[nombre] ? "" : datosServicio[nombre]).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
          <option value={OTRO}>Otro</option>
        </select>
      </Campo>
      {claveOtra[nombre] && (
        <Campo etiqueta="Otra contraseña">
          <input name={nombre} value={datosServicio[nombre]} onChange={cambiarServicio} maxLength={10} required autoFocus />
        </Campo>
      )}
    </>
  );

  const cuerpoGeneral = () => {
    const esEmpresa = general.tipo === "Empresa";
    return {
      first_name: esEmpresa ? "" : general.first_name,
      last_name: esEmpresa ? "" : general.last_name,
      company_name: esEmpresa ? general.company_name : "",
      documento: general.documento,
      phones: general.phones,
    };
  };

  const guardar = async (e) => {
    e.preventDefault();
    setError("");

    if (verGeneral) {
      if (general.tipo === "Empresa" && !general.company_name.trim()) {
        return setError("Escriba el nombre de la empresa");
      }

      if (general.tipo === "Persona" && (!general.first_name.trim() || !general.last_name.trim())) {
        return setError("Escriba nombre y apellido");
      }

      // NUIP / NIT: obligatorio al crear; al editar, solo puede quedar vacío
      // si el cliente aún no lo tenía (clientes importados)
      if (modo === "nuevo" || general.documento || cliente?.documento) {
        const errorDoc = errorDocumento(general.documento);
        if (errorDoc) return setError(errorDoc);
      }

      // Editar Datos: el nombre cambia de a una palabra por vez
      if (modo === "general" && !cambioNombrePermitido(cliente?.name || nombreDe(cliente), nombreDe(cuerpoGeneral()))) {
        return setError(MENSAJE_NOMBRE);
      }
    }

    // Ya instalado: el equipo debe estar definido (marca, puerto y contraseña)
    if (verInstalacion && instalado) {
      const esAntena = datosServicio.tipo_de_conexion === "ANTENA";
      const faltaRouter =
        !datosServicio.ip ||
        !datosServicio.mac ||
        !datosServicio.router ||
        !datosServicio.contrasena ||
        (!datosServicio.sin_puerto && datosServicio.puerto === "");
      const faltaAntena =
        esAntena &&
        (!datosServicio.antena_ip ||
          !datosServicio.antena_mac ||
          !datosServicio.antena_ref ||
          !datosServicio.antena_contrasena);
      if (faltaRouter || faltaAntena) {
        return setError(
          `Si ya está instalado, complete IP, MAC, marca, puerto y contraseña del router${esAntena ? ", e IP, MAC, marca y contraseña de la antena" : ""}`
        );
      }
    }

    // Costo de instalación opcional: vacío o 0 = sin cobro; si no, mayor a $10.000
    const costo = Number(costoInstalacion || 0);
    if (verInstalacion && !instalado && costo !== 0 && !(Number.isInteger(costo) && costo > 10000)) {
      return setError("El costo de instalación debe ser 0 (sin cobro) o mayor a $ 10.000");
    }

    try {
      setGuardando(true);

      const autor = usuario?.nombre || "";

      // Si queda pendiente de instalación se crea la tarea con su fecha de vencimiento
      const pendiente =
        verInstalacion && !instalado
          ? { solicitud: new Date().toISOString(), vence: (await calcularVence("Instalacion")).toISOString() }
          : undefined;

      const servicioEnviar = {
        ...datosServicio,
        service_individual_price: Number(datosServicio.service_individual_price) || 0,
      };

      // Si la conexión no es por antena, sus datos se borran; la antena no tiene puerto
      if (servicioEnviar.tipo_de_conexion !== "ANTENA") {
        Object.assign(servicioEnviar, ANTENA_VACIA);
      } else {
        Object.assign(servicioEnviar, { antena_puerto: "", antena_sin_puerto: true });
      }
      if (servicioEnviar.sin_puerto) servicioEnviar.puerto = "";

      let respuesta;

      if (modo === "nuevo") {
        respuesta = await api("", {
          method: "POST",
          body: {
            ...cuerpoGeneral(),
            servicio: servicioEnviar,
            instaladoDesde: instalado ? instaladoDesde : null,
            costoInstalacion: instalado ? undefined : Number(costoInstalacion || 0),
            pendiente,
            autor,
          },
        });
      } else if (modo === "general") {
        respuesta = await api(`/${cliente._id}`, { method: "PUT", body: { ...cuerpoGeneral(), autor } });
      } else if (editandoServicio) {
        const enviar = (extra = {}) =>
          api(`/${cliente._id}/servicios/${servicio._id}`, {
            method: "PUT",
            body: { ...servicioEnviar, autor, ...extra },
          });

        try {
          respuesta = await enviar();
        } catch (err) {
          // Cambio de plan: avisa la factura que se genera y pide confirmar
          if (err.estado !== 409 || !err.datos?.requiereConfirmacion || !confirmar) throw err;
          const acepta = await confirmar({
            titulo: "Cambio de plan",
            texto: err.datos.mensaje,
            textoAceptar: "Cambiar plan",
          });
          if (!acepta) return;
          respuesta = await enviar({ confirmarCambioPlan: true });
        }
      } else {
        respuesta = await api(`/${cliente._id}/servicios`, {
          method: "POST",
          body: {
            servicio: servicioEnviar,
            instaladoDesde: instalado ? instaladoDesde : null,
            costoInstalacion: instalado ? undefined : Number(costoInstalacion || 0),
            pendiente,
            autor,
          },
        });
      }

      onGuardado(respuesta);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  };

  const titulo =
    modo === "nuevo"
      ? "Nuevo cliente"
      : modo === "general"
        ? "Editar datos del cliente"
        : editandoServicio
          ? `Editar servicio ${servicio.service}`
          : "Agregar servicio";

  return (
    <form className="cliente-formulario" onSubmit={guardar}>
      <h2>{titulo}</h2>

      {verGeneral && (
        <fieldset>
          <legend>Datos generales</legend>

          <div className="cf-tipo">
            {["Persona", "Empresa"].map((tipo) => (
              <label key={tipo}>
                <input
                  type="radio"
                  name="tipo"
                  value={tipo}
                  checked={general.tipo === tipo}
                  onChange={cambiarGeneral}
                />
                {tipo}
              </label>
            ))}
          </div>

          {modo === "general" && (
            <p className="pago-info">El nombre no se puede cambiar, solo corregir la ortografía</p>
          )}

          <div className="cf-grilla">
            {general.tipo === "Persona" ? (
              <>
                <Campo etiqueta="Nombre *">
                  <input name="first_name" value={general.first_name} onChange={cambiarGeneral} maxLength={32} pattern="[^0-9]*" title="Sin números" required />
                </Campo>
                <Campo etiqueta="Apellido *">
                  <input name="last_name" value={general.last_name} onChange={cambiarGeneral} maxLength={32} pattern="[^0-9]*" title="Sin números" required />
                </Campo>
              </>
            ) : (
              <Campo etiqueta="Empresa *" ancho>
                <input name="company_name" value={general.company_name} onChange={cambiarGeneral} maxLength={32} required />
              </Campo>
            )}

            <Campo etiqueta={general.tipo === "Empresa" ? "NIT *" : "NUIP (cédula) *"}>
              <input
                name="documento"
                value={general.documento}
                onChange={cambiarGeneral}
                inputMode="numeric"
                maxLength={12}
                placeholder="Solo números, 7 a 12"
                required={modo === "nuevo" || Boolean(cliente?.documento)}
              />
            </Campo>

            <Campo etiqueta="Teléfonos (separados por coma)" ancho>
              <input name="phones" value={general.phones} onChange={cambiarGeneral} placeholder="3005006500, 6046503457" />
            </Campo>
          </div>
        </fieldset>
      )}

      {verServicio && (
        <>
          <fieldset>
            <legend>Servicio</legend>
            <div className="cf-grilla">
              <Campo etiqueta="Plan *">
                <input
                  name="service"
                  value={datosServicio.service}
                  onChange={cambiarServicio}
                  onBlur={(e) => setDatosServicio((actual) => ({ ...actual, service: formatearPlan(e.target.value) }))}
                  placeholder="Ej: 20 Megas rural"
                  maxLength={60}
                  required
                />
              </Campo>
              <Campo etiqueta="Valor mensual (sin IVA) *">
                <input
                  name="service_individual_price"
                  type="number"
                  min="0"
                  step="1"
                  value={datosServicio.service_individual_price}
                  onChange={cambiarServicio}
                  required
                />
              </Campo>
              <Campo etiqueta="Impuesto">
                <select name="service_tax_name" value={datosServicio.service_tax_name} onChange={cambiarServicio}>
                  <option value="">Ninguno</option>
                  <option value="IVA">IVA</option>
                </select>
              </Campo>
              <Campo etiqueta="% impuesto">
                <input
                  name="service_tax_rate_1"
                  type="number"
                  min="0"
                  max="99.9"
                  step="0.1"
                  value={datosServicio.service_tax_rate_1}
                  onChange={cambiarServicio}
                />
              </Campo>
              <Campo etiqueta="Tipo de conexión">
                <select name="tipo_de_conexion" value={datosServicio.tipo_de_conexion} onChange={cambiarServicio} required>
                  <option value="">Seleccione...</option>
                  <option value="UTP">UTP</option>
                  <option value="ANTENA">ANTENA</option>
                  <option value="FIBRA">FIBRA</option>
                </select>
              </Campo>
              <label className="cf-check">
                <input type="checkbox" name="factura_electronica" checked={datosServicio.factura_electronica} onChange={cambiarServicio} />
                Factura electrónica
              </label>
            </div>
          </fieldset>

          {verInstalacion && (
            <fieldset>
              <legend>Instalación</legend>
              <label className="cf-check">
                <input type="radio" checked={!instalado} onChange={() => setInstalado(false)} />
                Pendiente: crear tarea de Instalación (factura cuando se marque instalado)
              </label>
              {!instalado && (
                <label className="cf-campo cf-costo">
                  <span>Costo de instalación (opcional: vacío o 0 si ya pagó; si se escribe, queda como cobro pendiente)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={costoInstalacion}
                    onChange={(e) => setCostoInstalacion(e.target.value)}
                    placeholder="0 o mayor a 10.000"
                  />
                </label>
              )}
              <div className="cf-check">
                <label className="cf-check">
                  <input type="radio" checked={instalado} onChange={() => setInstalado(true)} />
                  Ya está instalado, factura desde
                </label>
                <input
                  type="date"
                  value={instaladoDesde}
                  onChange={(e) => setInstaladoDesde(e.target.value)}
                  onFocus={() => setInstalado(true)}
                  required={instalado}
                />
              </div>
            </fieldset>
          )}

          <fieldset>
            <legend>Ubicación del servicio</legend>
            <div className="cf-grilla">
              <Campo etiqueta={pendienteNuevo ? "Dirección *" : "Dirección"} ancho>
                <input
                  name="note"
                  value={datosServicio.note}
                  onChange={cambiarServicio}
                  maxLength={32}
                  required={pendienteNuevo}
                />
              </Campo>
              <Campo etiqueta="País">
                <input name="country" value={datosServicio.country} onChange={cambiarServicio} maxLength={32} />
              </Campo>
              <Campo etiqueta="Municipio *">
                <select name="city" value={datosServicio.city} onChange={cambiarServicio} required>
                  <option value="">Seleccione...</option>
                  {conActual(red?.municipios || [], datosServicio.city).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </Campo>
              {!pendienteNuevo && (
              <>
              <Campo etiqueta="Core *">
                <select
                  name="core"
                  value={datosServicio.core}
                  onChange={cambiarServicio}
                  disabled={!datosServicio.city}
                  required
                >
                  <option value="">{datosServicio.city ? "Seleccione..." : "Primero el municipio"}</option>
                  {conActual(red?.cores[datosServicio.city] || [], datosServicio.core).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </Campo>
              <Campo etiqueta="Nodo *" ancho>
                <select
                  name="nodo_nap"
                  value={datosServicio.nodo_nap}
                  onChange={cambiarServicio}
                  disabled={!datosServicio.core}
                  required
                >
                  <option value="">{datosServicio.core ? "Seleccione..." : "Primero el Core"}</option>
                  {conActual((red?.nodos[datosServicio.core] || []).map((n) => n.nodo), datosServicio.nodo_nap).map(
                    (n) => (
                      <option key={n} value={n}>{n}</option>
                    ),
                  )}
                </select>
              </Campo>
              <Campo etiqueta="Zona">
                <div className="cf-forzado">{datosServicio.zona || "Según el nodo"}</div>
              </Campo>
              </>
              )}
            </div>
            {pendienteNuevo && (
              <p className="cf-nota">Core, nodo, router y antena los define Soporte cuando el técnico pida la IP.</p>
            )}
          </fieldset>

          {sugerirIp && libres && (
            <p className={`datos-red-rango${libres.puenteEnLinea ? "" : " sin-puente"}`}>
              {libres.error
                ? libres.error
                : libres.rango
                  ? `Rango de ${datosServicio.nodo_nap}: ${libres.desde} a ${libres.hasta}. Al guardar, el puente crea el ARP y la cola.`
                  : `No se conoce el rango de ${datosServicio.nodo_nap}: escriba la IP`}
              {!libres.puenteEnLinea && " Puente sin conexión: se crearán cuando vuelva."}
            </p>
          )}

          {!pendienteNuevo && (
          <fieldset>
            <legend>Router</legend>
            <div className="cf-grilla">
              <Campo etiqueta="Marca">
                <select name="router" value={datosServicio.router} onChange={cambiarServicio}>
                  {sinEquipo && <option value="">Sin definir</option>}
                  {conGuardado(routersDe(datosServicio.tipo_de_conexion), datosServicio.router).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </Campo>
              <Campo etiqueta="IP">
                {selectorIp("ip", "172.22.14.4")}
              </Campo>
              <Campo etiqueta="MAC">
                <input name="mac" value={datosServicio.mac} onChange={cambiarServicio} placeholder="00:00:00:00:00:00" />
              </Campo>
              <Campo etiqueta="Puerto">
                <select value={valorPuerto} onChange={cambiarPuerto}>
                  {sinEquipo && <option value={PUERTO_SIN_DEFINIR}>Sin definir</option>}
                  <option value="">Sin Puerto</option>
                  {conGuardado([PUERTO_ROUTER], valorPuerto).map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </Campo>
              {listaClave("contrasena", CLAVES_ROUTER)}
            </div>
          </fieldset>
          )}

          {/* Solo cuando la conexión es por antena */}
          {!pendienteNuevo && datosServicio.tipo_de_conexion === "ANTENA" && (
            <fieldset>
              <legend>Antena</legend>
              <div className="cf-grilla">
                <Campo etiqueta="Marca">
                  <select name="antena_ref" value={datosServicio.antena_ref} onChange={cambiarServicio}>
                    {sinEquipo && <option value="">Sin definir</option>}
                    {conGuardado(ANTENAS, datosServicio.antena_ref).map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </Campo>
                <Campo etiqueta="IP">
                  {selectorIp("antena_ip", "")}
                </Campo>
                <Campo etiqueta="MAC">
                  <input name="antena_mac" value={datosServicio.antena_mac} onChange={cambiarServicio} placeholder="00:00:00:00:00:00" />
                </Campo>
                <Campo etiqueta="Puerto">
                  <div className="cf-forzado">Sin puerto</div>
                </Campo>
                {listaClave("antena_contrasena", CLAVES_ANTENA)}
              </div>
            </fieldset>
          )}

          {editandoServicio && (
            <p className="cf-nota">
              Si cambia el valor mensual, lo que ya debe se conserva con el valor anterior. Si el plan estaba en $0,
              empieza a cobrar desde hoy.
            </p>
          )}
        </>
      )}

      {error && <div className="clientes-error">{error}</div>}

      <div className="cf-botones">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando..." : "Guardar"}
        </button>
      </div>
    </form>
  );
}

export default ClienteFormulario;
