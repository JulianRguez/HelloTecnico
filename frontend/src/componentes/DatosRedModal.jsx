import { useCallback, useEffect, useState } from "react";
import { api } from "../utils/clientesApi";
import {
  ANTENAS,
  CLAVES_ANTENA,
  CLAVES_ROUTER,
  OTRO,
  PUERTO_ROUTER,
  oPrimero,
  routersDe,
} from "../utils/equipos";
import "./Clientes.css";

/*
  ============================================================
  DATOS DE RED DEL SERVICIO (modal obligatorio de Soporte)
  ------------------------------------------------------------
  - Pedir IP: un técnico la pidió; sale a todos los de Soporte y no
    se puede cerrar hasta guardarlo (o hasta que otro lo resuelva).
  - Ficha del cliente: si al servicio le falta algún dato del router
    (o de la antena si es ANTENA) se pide antes de cualquier acción,
    excepto Pagó.
  Todo es obligatorio. Marca, puerto y contraseñas se eligen de listas.
  IP: al elegir Core e interface (nodo) se sugiere la IP libre más baja
  del rango (.3 a .250); con antena, dos. Soporte la confirma o elige
  otra de la lista ("Otra" deja escribirla). Al guardar, el puente crea
  el ARP y la cola en el MikroTik (y borra los anteriores si cambió).
  "Sin Puerto" se guarda vacío. En contraseñas, "Otro" deja escribir
  hasta 10 caracteres. La antena no tiene puerto.
  ============================================================
*/

const TIPOS = ["UTP", "ANTENA", "FIBRA"];

const SIN_PUERTO = "0000"; // así lo entiende el servidor: se guarda vacío
const PUERTOS = [SIN_PUERTO, PUERTO_ROUTER];



// Catálogo de red (Municipio -> Core -> Nodo/Zona), se pide una sola vez
let catalogoRed = null;

// 00:00:00:00:00:00 mientras se escribe
const formatearMac = (valor) =>
  (valor.toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 12).match(/.{1,2}/g) || []).join(":");

const puertoTexto = (puerto, sin) => (puerto != null ? String(puerto) : sin ? "0000" : "");

const conActual = (lista, actual) => (actual && !lista.includes(actual) ? [actual, ...lista] : lista);

const OTRA_IP = "__otra__";

const haceCuanto = (fecha) => {
  if (!fecha) return "nunca";
  const min = Math.round((Date.now() - new Date(fecha).getTime()) / 60000);
  if (min < 1) return "hace menos de 1 min";
  if (min < 60) return `hace ${min} min`;
  return `hace ${Math.round(min / 60)} h`;
};

function DatosRedModal({ cliente, servicio, solicitud, autor, onGuardado, onCancelar, aviso }) {
  const [red, setRed] = useState(catalogoRed);
  const [datos, setDatos] = useState({
    tipo_de_conexion: servicio.tipo_de_conexion || "",
    city: servicio.city || "",
    core: servicio.core || "",
    nodo_nap: servicio.nodo_nap || "",
    router: oPrimero(servicio.router, routersDe(servicio.tipo_de_conexion)),
    ip: servicio.ip || "",
    mac: solicitud?.mac || servicio.mac || "", // la que envió el técnico al pedir IP
    puerto: puertoTexto(servicio.puerto, servicio.sin_puerto) || SIN_PUERTO,
    contrasena: oPrimero(servicio.contrasena, CLAVES_ROUTER),
    antena_ref: oPrimero(servicio.antena_ref, ANTENAS),
    antena_ip: servicio.antena_ip || "",
    antena_mac: solicitud?.antena_mac || servicio.antena_mac || "",
    antena_puerto: SIN_PUERTO, // las antenas no tienen puerto
    antena_contrasena: oPrimero(servicio.antena_contrasena, CLAVES_ANTENA),
    respuesta: "", // nota para el técnico (solo en Pedir IP)
  });
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Contraseñas escritas a mano ("Otro")
  const [otro, setOtro] = useState({ contrasena: false, antena_contrasena: false });
  // IP escritas a mano ("Otra")
  const [ipManual, setIpManual] = useState({ ip: false, antena_ip: false });
  // IP libres de la interface elegida
  const [libres, setLibres] = useState(null);

  // Lo que hoy tiene el servicio en el MikroTik
  const actual = servicio.ip
    ? { core: servicio.core, nodo: servicio.nodo_nap, ip: servicio.ip, mac: servicio.mac, antena_ip: servicio.antena_ip }
    : null;
  const mismaInterfaz = Boolean(actual && actual.core === datos.core && actual.nodo === datos.nodo_nap);

  const buscarLibres = useCallback(async () => {
    if (!datos.core || !datos.nodo_nap) return setLibres(null);
    try {
      const q = new URLSearchParams({ core: datos.core, interfaz: datos.nodo_nap, servicioId: servicio._id });
      setLibres(await api(`/ips-libres?${q}`, { base: "puente" }));
    } catch (err) {
      setLibres({ error: err.message, libres: [] });
    }
  }, [datos.core, datos.nodo_nap, servicio._id]);

  useEffect(() => {
    buscarLibres();
  }, [buscarLibres]);

  // Mientras el puente lee el ARP, se vuelve a preguntar
  useEffect(() => {
    if (!libres?.lecturaPendiente) return undefined;
    const t = setTimeout(buscarLibres, 4000);
    return () => clearTimeout(t);
  }, [libres, buscarLibres]);

  // Al llegar la lista: se propone la actual (si sigue en la misma interface) o la libre más baja
  useEffect(() => {
    if (!libres || libres.error) return;
    setIpManual({ ip: false, antena_ip: false });
    setDatos((d) => {
      const lista = libres.libres || [];
      const ip = mismaInterfaz && actual.ip ? actual.ip : lista[0] || "";
      const antenaIp =
        mismaInterfaz && actual.antena_ip ? actual.antena_ip : lista.find((x) => x !== ip) || "";
      return { ...d, ip, antena_ip: antenaIp };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libres]);

  const leerArpAhora = async () => {
    try {
      await api("/leer-arp", { method: "POST", base: "puente", body: { core: datos.core, autor } });
      setLibres((l) => ({ ...l, lecturaPendiente: true }));
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    if (catalogoRed) return;
    api("/red")
      .then((r) => {
        catalogoRed = r;
        setRed(r);
      })
      .catch(() => setError("No se pudo cargar el catálogo de red"));
  }, []);

  const zona = (red?.nodos[datos.core] || []).find((n) => n.nodo === datos.nodo_nap)?.zona || "";

  const cambiar = (e) => {
    const { name, value } = e.target;

    setDatos((actual) => {
      const nuevo = { ...actual, [name]: name.endsWith("mac") ? formatearMac(value) : value };

      // Listas encadenadas: al cambiar uno se limpian los de abajo si ya no aplican
      if (name === "city" && !(red?.cores[value] || []).includes(nuevo.core)) {
        nuevo.core = "";
        nuevo.nodo_nap = "";
      }
      if (name === "core" && !(red?.nodos[value] || []).some((n) => n.nodo === nuevo.nodo_nap)) {
        nuevo.nodo_nap = "";
      }
      // UTP / ANTENA usan la lista de routers UTP; FIBRA la suya
      if (name === "tipo_de_conexion" && !routersDe(value).includes(nuevo.router)) {
        nuevo.router = routersDe(value)[0];
      }
      return nuevo;
    });
  };

  const guardar = async (e) => {
    e.preventDefault();
    setError("");

    try {
      setGuardando(true);
      const respuesta = await api(`/${cliente._id}/servicios/${servicio._id}/datos-red`, {
        method: "PUT",
        body: { ...datos, tareaId: solicitud?.tareaId, autor },
      });
      await onGuardado(respuesta);
    } catch (err) {
      setError(err.message);
      setGuardando(false);
    }
  };

  const esAntena = datos.tipo_de_conexion === "ANTENA";

  // Lista desplegable; el valor guardado que no esté en la lista se muestra también
  const lista = (nombre, etiqueta, opciones, textos = {}) => (
    <label className="cf-campo">
      <span>{etiqueta}</span>
      <select name={nombre} value={datos[nombre]} onChange={cambiar} required>
        {conActual(opciones, datos[nombre]).map((o) => (
          <option key={o} value={o}>{textos[o] || o}</option>
        ))}
      </select>
    </label>
  );

  // Contraseña: lista + "Otro" (vacía el campo y deja escribir hasta 10 caracteres)
  const elegirClave = (nombre) => (e) => {
    const { value } = e.target;
    const esOtro = value === OTRO;
    setOtro((actual) => ({ ...actual, [nombre]: esOtro }));
    setDatos((actual) => ({ ...actual, [nombre]: esOtro ? "" : value }));
  };

  const clave = (nombre, opciones) => (
    <>
      <label className="cf-campo">
        <span>Contraseña</span>
        <select value={otro[nombre] ? OTRO : datos[nombre]} onChange={elegirClave(nombre)} required>
          {conActual(opciones, otro[nombre] ? "" : datos[nombre]).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
          <option value={OTRO}>Otro</option>
        </select>
      </label>
      {otro[nombre] && (
        <label className="cf-campo">
          <span>Otra contraseña</span>
          <input name={nombre} value={datos[nombre]} onChange={cambiar} required maxLength={10} autoFocus />
        </label>
      )}
    </>
  );

  // IP: lista de libres (+ la actual) o "Otra" para escribirla
  const opcionesIp = (nombre) => {
    const propia = mismaInterfaz ? (nombre === "ip" ? actual.ip : actual.antena_ip) : null;
    const otraElegida = nombre === "ip" ? datos.antena_ip : datos.ip;
    const lista = (libres?.libres || []).filter((x) => x !== otraElegida || x === datos[nombre]);
    return propia && !lista.includes(propia) ? [propia, ...lista] : lista;
  };

  const elegirIp = (nombre) => (e) => {
    const { value } = e.target;
    const manual = value === OTRA_IP;
    setIpManual((m) => ({ ...m, [nombre]: manual }));
    setDatos((d) => ({ ...d, [nombre]: manual ? "" : value }));
  };

  const selectorIp = (nombre) => {
    const opciones = opcionesIp(nombre);
    const propia = mismaInterfaz ? (nombre === "ip" ? actual.ip : actual.antena_ip) : null;
    const sinLista = !opciones.length;
    if (sinLista || ipManual[nombre]) {
      return (
        <label className="cf-campo">
          <span>IP {sinLista ? "(escríbala)" : "(otra)"}</span>
          <input
            name={nombre}
            value={datos[nombre]}
            onChange={cambiar}
            required
            maxLength={15}
            placeholder={libres?.rango ? `${libres.rango}.x` : "0.0.0.0"}
            inputMode="decimal"
          />
          {!sinLista && (
            <button type="button" className="datos-red-link" onClick={() => setIpManual((m) => ({ ...m, [nombre]: false }))}>
              Volver a la lista
            </button>
          )}
        </label>
      );
    }
    return (
      <label className="cf-campo">
        <span>IP sugerida</span>
        <select value={datos[nombre]} onChange={elegirIp(nombre)} required>
          {opciones.map((ip, i) => (
            <option key={ip} value={ip}>
              {ip}
              {ip === propia ? " (actual)" : i === (propia ? 1 : 0) ? " (sugerida)" : ""}
            </option>
          ))}
          <option value={OTRA_IP}>Otra...</option>
        </select>
      </label>
    );
  };

  const campo = (nombre, etiqueta, extra = {}) => (
    <label className="cf-campo">
      <span>{etiqueta}</span>
      <input name={nombre} value={datos[nombre]} onChange={cambiar} required maxLength={32} {...extra} />
    </label>
  );

  return (
    <div className="cl-modal datos-red-fondo clientes">
      <div className="cl-modal-contenido datos-red">
        <form onSubmit={guardar}>
          {solicitud ? (
            <>
              <h2>{actual ? "Cambio de IP" : "Pedir IP"} · {solicitud.tecnico}</h2>
              <p className="datos-red-info">
                <b>{solicitud.accion}</b> de <b>{cliente.name}</b> · {servicio.service}
              </p>
              {solicitud.nota && (
                <p className="datos-red-nota">
                  Nota de {solicitud.tecnico}: <b>{solicitud.nota}</b>
                </p>
              )}
              {solicitud.mac && (
                <p className="datos-red-info">
                  MAC enviada por {solicitud.tecnico}: <b>{solicitud.mac}</b>
                  {solicitud.antena_mac && (
                    <>
                      {" "}· Antena: <b>{solicitud.antena_mac}</b>
                    </>
                  )}
                </p>
              )}
              {solicitud.direccionNueva && (
                <p className="datos-red-info">
                  Nueva dirección: <b>{solicitud.direccionNueva}</b>
                </p>
              )}
            </>
          ) : (
            <>
              <h2>Complete los datos de red</h2>
              <p className="datos-red-info">
                <b>{cliente.name}</b> · {servicio.service}
                <br />
                Falta: {(servicio.faltanDatos || []).join(", ")}
              </p>
            </>
          )}

          {aviso && <p className="datos-red-aviso">{aviso}</p>}

          {solicitud && (
            <label className="cf-campo datos-red-respuesta">
              <span>Responder a {solicitud.tecnico} (opcional)</span>
              <textarea
                name="respuesta"
                value={datos.respuesta}
                onChange={cambiar}
                maxLength={100}
                rows={2}
                placeholder="Ej: La clave de conexión de la antena a la sectorial es ..."
              />
              <small>{datos.respuesta.length}/100</small>
            </label>
          )}


          <div className="cf-grilla">
            <label className="cf-campo">
              <span>Tipo de conexión</span>
              <select name="tipo_de_conexion" value={datos.tipo_de_conexion} onChange={cambiar} required>
                <option value="">Seleccione...</option>
                {TIPOS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>

            <label className="cf-campo">
              <span>Municipio</span>
              <select name="city" value={datos.city} onChange={cambiar} required>
                <option value="">Seleccione...</option>
                {conActual(red?.municipios || [], datos.city).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>

            <label className="cf-campo">
              <span>Core</span>
              <select name="core" value={datos.core} onChange={cambiar} required disabled={!datos.city}>
                <option value="">Seleccione...</option>
                {conActual(red?.cores[datos.city] || [], datos.core).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="cf-campo">
              <span>Nodo</span>
              <select name="nodo_nap" value={datos.nodo_nap} onChange={cambiar} required disabled={!datos.core}>
                <option value="">Seleccione...</option>
                {conActual((red?.nodos[datos.core] || []).map((n) => n.nodo), datos.nodo_nap).map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>

            <label className="cf-campo">
              <span>Zona (según el nodo)</span>
              <div className="cf-forzado">{zona || "—"}</div>
            </label>
          </div>

          {actual && (
            <p className="datos-red-actual">
              Actual: <b>{actual.core}</b> · <b>{actual.nodo}</b> · IP <b>{actual.ip}</b> · MAC {actual.mac || "—"}
              {actual.antena_ip && <> · Antena {actual.antena_ip}</>}
              {!mismaInterfaz && datos.nodo_nap && (
                <span className="datos-red-cambio"> → se borra su ARP y su cola, y se crean en {datos.nodo_nap}</span>
              )}
            </p>
          )}

          {datos.nodo_nap && libres && (
            <p className={`datos-red-rango${libres.puenteEnLinea ? "" : " sin-puente"}`}>
              {libres.error
                ? libres.error
                : libres.rango
                  ? `Rango ${libres.desde} a ${libres.hasta} · ARP leído ${haceCuanto(libres.fecha)}`
                  : `No se conoce el rango de ${datos.nodo_nap}: el puente aún no ha leído el ARP de ${datos.core}`}
              {libres.lecturaPendiente ? (
                <span> · Leyendo ARP...</span>
              ) : (
                <button type="button" className="datos-red-link" onClick={leerArpAhora}>
                  Leer ARP ahora
                </button>
              )}
              {!libres.puenteEnLinea && (
                <span className="datos-red-cambio">
                  {" "}· Puente sin conexión: el ARP y la cola se crearán cuando vuelva
                </span>
              )}
            </p>
          )}

          <h3>Router</h3>
          <div className="cf-grilla">
            {lista("router", "Marca", routersDe(datos.tipo_de_conexion))}
            {selectorIp("ip")}
            {campo("mac", "MAC", { placeholder: "00:00:00:00:00:00", maxLength: 17 })}
            {lista("puerto", "Puerto", PUERTOS, { [SIN_PUERTO]: "Sin Puerto" })}
            {clave("contrasena", CLAVES_ROUTER)}
          </div>

          {esAntena && (
            <>
              <h3>Antena</h3>
              <div className="cf-grilla">
                {lista("antena_ref", "Marca", ANTENAS)}
                {selectorIp("antena_ip")}
                {campo("antena_mac", "MAC", { placeholder: "00:00:00:00:00:00", maxLength: 17 })}
                <label className="cf-campo">
                  <span>Puerto</span>
                  <div className="cf-forzado">Sin puerto</div>
                </label>
                {clave("antena_contrasena", CLAVES_ANTENA)}
              </div>
            </>
          )}

          {error && <div className="clientes-error">{error}</div>}

          <div className="cf-botones">
            {onCancelar && (
              <button type="button" className="boton-secundario" onClick={onCancelar} disabled={guardando}>
                Cancelar
              </button>
            )}
            <button type="submit" className="boton-primario" disabled={guardando}>
              {guardando ? "Guardando..." : "Guardar datos"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default DatosRedModal;
