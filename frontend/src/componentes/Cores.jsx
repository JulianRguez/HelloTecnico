import { useEffect, useRef, useState } from "react";
import { X, Download, Ban, Upload } from "lucide-react";
import { api, pesos, descargar, usuarioActual } from "../utils/clientesApi";

/*
  Suspensión por Core.
  - Generar:   descarga el TXT para MikroTik (/ip arp + disable ...).
  - Suspender: descarga primero una copia de respaldo del Core,
               muestra la lista, pide confirmación y pone la fecha
               de hoy en Billing_suspended a los incluidos.
  - Restaurar: carga una copia de respaldo si algo salió mal.
*/

const marcaTiempo = () => {
  const ahora = new Date();
  ahora.setMinutes(ahora.getMinutes() - ahora.getTimezoneOffset());
  return ahora.toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
};

function Lista({ titulo, items }) {
  if (!items.length) return null;

  return (
    <>
      <h4>{titulo} ({items.length})</h4>
      <ul className="lista-suspension">
        {items.map((i) => (
          <li key={i.servicioId}>
            <span>{i.name}</span>
            <span>{i.service}</span>
            <span>{i.ip || "sin IP"}</span>
            <b>{pesos(i.deuda)}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

function Cores({ clave, onCerrar, onCambio, confirmar, avisar }) {
  const usuario = usuarioActual();
  const [cores, setCores] = useState([]);
  const [detalle, setDetalle] = useState(null); // resultado de "generar"
  const [cargando, setCargando] = useState(false);
  const archivoRef = useRef(null);

  const cargar = async () => {
    try {
      setCargando(true);
      setCores(await api("/cores", { clave }));
    } catch (err) {
      await avisar({ titulo: "Error", texto: err.message });
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  const generar = async (core) => {
    try {
      setCargando(true);
      const datos = await api(`/cores/${encodeURIComponent(core)}/generar`, { clave });
      setDetalle(datos);

      if (datos.incluidos.length === 0) {
        await avisar({ titulo: core, texto: "No hay servicios para suspender en este Core." });
        return;
      }

      descargar(`suspender_${core}_${marcaTiempo()}.txt`, datos.texto);
    } catch (err) {
      await avisar({ titulo: "No se pudo generar", texto: err.message });
    } finally {
      setCargando(false);
    }
  };

  const suspender = async (core) => {
    try {
      setCargando(true);

      // 1. Copia de respaldo antes de cualquier cambio
      const respaldo = await api(`/cores/${encodeURIComponent(core)}/respaldo`, { clave });
      descargar(`respaldo_${core}_${marcaTiempo()}.json`, JSON.stringify(respaldo), "application/json");

      // 2. Lista actual
      const datos = await api(`/cores/${encodeURIComponent(core)}/generar`, { clave });
      setDetalle(datos);

      if (datos.incluidos.length === 0) {
        await avisar({ titulo: core, texto: "No hay servicios para suspender en este Core." });
        return;
      }

      setCargando(false);

      // 3. Confirmación
      const acepta = await confirmar({
        titulo: `Suspender ${core}`,
        texto: `Se pondrá la fecha de hoy como suspensión a ${datos.incluidos.length} servicio(s) (lista abajo). Ya se descargó la copia de respaldo.`,
        textoAceptar: "Suspender",
      });

      if (!acepta) return;

      setCargando(true);

      // 4. Aplicar
      const resultado = await api(`/cores/${encodeURIComponent(core)}/suspender`, {
        method: "POST",
        clave,
        body: { servicios: datos.incluidos.map((i) => i.servicioId), autor: usuario?.nombre || "" },
      });

      await avisar({
        titulo: `${core} suspendido`,
        texto: `Se suspendieron ${resultado.suspendidos} servicio(s).`,
      });

      setDetalle(null);
      await cargar();
      onCambio?.();
    } catch (err) {
      await avisar({ titulo: "No se pudo suspender", texto: err.message });
    } finally {
      setCargando(false);
    }
  };

  const restaurar = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = "";
    if (!archivo) return;

    try {
      const copia = JSON.parse(await archivo.text());

      if (copia.tipo !== "respaldo-core") {
        throw new Error("El archivo no es una copia de respaldo de un Core");
      }

      const acepta = await confirmar({
        titulo: "Restaurar copia",
        texto: `Se devolverán ${copia.clientes.length} cliente(s) del ${copia.core} a como estaban el ${new Date(copia.fecha).toLocaleString("es-CO")}. Los cambios hechos después a esos clientes se perderán.`,
        textoAceptar: "Restaurar",
      });

      if (!acepta) return;

      setCargando(true);
      const resultado = await api("/restaurar", { method: "POST", body: copia, clave });

      await avisar({
        titulo: "Copia restaurada",
        texto: `Se restauraron ${resultado.restaurados} de ${resultado.total} cliente(s).`,
      });

      await cargar();
      onCambio?.();
    } catch (err) {
      await avisar({ titulo: "No se pudo restaurar", texto: err.message });
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="cores">
      <header className="cores-encabezado">
        <h2>Suspensión por falta de pago</h2>
        {onCerrar && (
          <button type="button" className="boton-icono" onClick={onCerrar} title="Cerrar">
            <X size={20} />
          </button>
        )}
      </header>

      <p className="cf-nota">
        Entran los servicios activos que deben $15.000 o más (sus facturas más sus propios otros cobros), que no
        tienen "No suspender" y cuyo plan es mayor a $0. Los planes en $0 nunca se suspenden.
      </p>

      <ul className="lista-cores">
        {cores.map((c) => (
          <li key={c.core}>
            <strong>{c.core}</strong>
            <span>
              {c.aSuspender} a suspender
              {c.sinIp > 0 && <em> · {c.sinIp} sin IP válida</em>}
            </span>
            <button type="button" onClick={() => generar(c.core)} disabled={cargando}>
              <Download size={15} /> Generar
            </button>
            <button type="button" className="boton-peligro" onClick={() => suspender(c.core)} disabled={cargando}>
              <Ban size={15} /> Suspender
            </button>
          </li>
        ))}

        {!cargando && cores.length === 0 && <li className="vacio">No hay clientes con Core registrado.</li>}
      </ul>

      {detalle && (
        <div className="cores-detalle">
          <Lista titulo={`${detalle.core}: se suspenden`} items={detalle.incluidos} />
          <Lista titulo="Sin IP válida (no van en el TXT, revíselos)" items={detalle.sinIp} />
        </div>
      )}

      <div className="cores-pie">
        <button type="button" onClick={() => archivoRef.current?.click()} disabled={cargando}>
          <Upload size={15} /> Restaurar copia de respaldo
        </button>
        <input ref={archivoRef} type="file" accept=".json,application/json" hidden onChange={restaurar} />
      </div>
    </div>
  );
}

export default Cores;
