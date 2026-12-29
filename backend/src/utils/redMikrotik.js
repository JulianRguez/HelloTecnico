/*
  ============================================================
  IP LIBRES Y ÓRDENES PARA EL MIKROTIK
  ------------------------------------------------------------
  - Cada nodo es una interface del Core con su rango /24
    (ej: PESCADOR/NODO2 = 172.21.12.x; la .2 es el equipo del nodo).
  - IP para clientes: de la .3 a la .250, siempre la más baja libre.
  - Libre = no está en el ARP del Core (ni deshabilitada), no es de
    ningún servicio no retirado y no tiene una orden pendiente.
  - Al guardar los datos de red se le pide al puente:
      quitar_cliente: borra el ARP y la cola anteriores (cambio de IP,
                      de interface, de Core o traslado) y al retirar.
      poner_cliente:  crea o actualiza el ARP del router (y de la antena)
                      y la cola con la velocidad del plan. En un cambio de
                      plan solo se actualiza la cola.
  ============================================================
*/
import Cliente from "../models/cliente.model.js";
import { ArpCore, IpSistema, OrdenPuente } from "../models/puente.model.js";

export const PRIMERA_IP = 3;
export const ULTIMA_IP = 250;

const prefijo = (ip) => String(ip || "").split(".").slice(0, 3).join(".");
const ultimo = (ip) => Number(String(ip || "").split(".")[3]);

/* IP de cliente: solo de la .3 a la .250 (la .1 es del Core y la .2 del equipo del nodo) */
export const ipDeCliente = (ip) => {
  const n = ultimo(ip);
  return Number.isInteger(n) && n >= PRIMERA_IP && n <= ULTIMA_IP;
};

/* ¿Esa IP está marcada como del sistema (equipo de la red) en ese Core? */
export const esIpDelSistema = async (core, ip) => Boolean(ip && (await IpSistema.exists({ core, ip })));

/*
  Una cola solo se pone a la IP del router de un cliente: nunca a la .1, la .2,
  fuera de .3 a .250, ni a una IP del sistema.
*/
const colaPermitida = async (core, ip) => ipDeCliente(ip) && !(await esIpDelSistema(core, ip));

/* Rango (3 primeros números) de la interface: IP → Addresses o, si no, la .2 del ARP */
export const rangoDeInterfaz = (lectura, interfaz) => {
  const direccion = (lectura?.direcciones || []).find((d) => d.interfaz === interfaz);
  if (direccion?.address) return prefijo(direccion.address.split("/")[0]);

  const entradas = (lectura?.entradas || []).filter((e) => e.interfaz === interfaz);
  const nodo = entradas.find((e) => ultimo(e.ip) === 2);
  if (nodo) return prefijo(nodo.ip);

  // El rango que más se repite en esa interface
  const cuenta = {};
  for (const e of entradas) cuenta[prefijo(e.ip)] = (cuenta[prefijo(e.ip)] || 0) + 1;
  return Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
};

/* IP ocupadas: ARP del Core + servicios no retirados (menos el que se edita) + órdenes pendientes */
const ipsOcupadas = async (core, lectura, servicioId) => {
  const usadas = new Set((lectura?.entradas || []).map((e) => e.ip));

  const clientes = await Cliente.find(
    { $or: [{ "services.ip": { $ne: null } }, { "services.antena_ip": { $ne: null } }] },
    { "services._id": 1, "services.ip": 1, "services.antena_ip": 1, "services.retirado": 1 }
  ).lean();
  for (const c of clientes) {
    for (const s of c.services || []) {
      if (s.retirado || (servicioId && String(s._id) === String(servicioId))) continue;
      if (s.ip) usadas.add(s.ip);
      if (s.antena_ip) usadas.add(s.antena_ip);
    }
  }

  const sistema = await IpSistema.find({ core }, { ip: 1 }).lean();
  for (const s of sistema) usadas.add(s.ip);

  const pendientes = await OrdenPuente.find({ core, tipo: "poner_cliente", estado: "Pendiente" }).lean();
  for (const o of pendientes) for (const a of o.datos?.arp || []) usadas.add(a.ip);

  return usadas;
};

/*
  IP libres de una interface: { rango, libres: [...], fecha, actual }
  "actual" = IP del servicio si ya está en esa interface (se puede conservar).
*/
export const ipsLibres = async ({ core, interfaz, servicioId = null, cantidad = 8 }) => {
  const lectura = await ArpCore.findOne({ core }).lean();
  const rango = rangoDeInterfaz(lectura, interfaz);
  if (!rango) return { rango: null, libres: [], fecha: lectura?.fecha || null };

  const usadas = await ipsOcupadas(core, lectura, servicioId);
  const libres = [];
  for (let n = PRIMERA_IP; n <= ULTIMA_IP && libres.length < cantidad; n += 1) {
    const ip = `${rango}.${n}`;
    if (!usadas.has(ip)) libres.push(ip);
  }
  return { rango, libres, fecha: lectura?.fecha || null };
};

/* ¿La IP está en el ARP del Core? (para no asignar una IP de un equipo) */
export const entradaArp = async (core, ip) => {
  const lectura = await ArpCore.findOne({ core, "entradas.ip": ip }).lean();
  return lectura?.entradas?.find((e) => e.ip === ip) || null;
};

export const rangoDe = async (core, interfaz) => rangoDeInterfaz(await ArpCore.findOne({ core }).lean(), interfaz);

export const megasDePlan = (plan) => Number(String(plan || "").match(/(\d+)\s*MEGAS/i)?.[1]) || 0;

/* Nombre de la cola: "PEDRO PEREZ", "PEDRO PEREZ 2" (segundo servicio)... */
export const nombreCola = (cliente, servicio) => {
  const posicion = cliente.services.findIndex((s) => String(s._id) === String(servicio._id)) + 1;
  return (posicion > 1 ? `${cliente.name} ${posicion}` : cliente.name).slice(0, 60);
};

/*
  Compara el servicio antes y después y deja las órdenes para el puente.
  antes: { core, nodo_nap, ip, mac, antena_ip, antena_mac }
  Devuelve el texto para el historial ("" si no hubo cambios de red).
*/
export const ordenarCambiosDeRed = async (cliente, servicio, antes, autor) => {
  const ahora = {
    core: servicio.core,
    nodo_nap: servicio.nodo_nap,
    ip: servicio.ip || null,
    mac: servicio.mac || null,
    antena_ip: servicio.antena_ip || null,
    antena_mac: servicio.antena_mac || null,
  };
  const igual = ["core", "nodo_nap", "ip", "mac", "antena_ip", "antena_mac"].every((k) => (antes[k] || null) === ahora[k]);
  if (igual || !ahora.ip || !ahora.mac) return "";

  const textos = [];

  // Lo anterior se borra si cambió el Core o la IP (cambio de interface o traslado)
  const ipsViejas = [];
  if (antes.ip && (antes.core !== ahora.core || antes.ip !== ahora.ip)) ipsViejas.push(antes.ip);
  if (antes.antena_ip && (antes.core !== ahora.core || antes.antena_ip !== ahora.antena_ip)) ipsViejas.push(antes.antena_ip);
  if (ipsViejas.length && antes.core) {
    await OrdenPuente.create({
      tipo: "quitar_cliente",
      core: antes.core,
      ip: ipsViejas[0],
      autor,
      clienteId: cliente._id,
      datos: { ips: ipsViejas, colaIp: ipsViejas.includes(antes.ip) ? antes.ip : null, colaNombre: cliente.name },
    });
    textos.push(`borrar ARP ${ipsViejas.join(", ")}${antes.ip ? " y su cola" : ""} en ${antes.core}`);
  }

  // Lo nuevo: ARP del router, de la antena y la cola
  const mismaIp = (vieja, nueva) => antes.core === ahora.core && vieja && vieja === nueva;
  const arp = [
    { ip: ahora.ip, mac: ahora.mac, interfaz: ahora.nodo_nap, comentario: cliente.name, actualizar: mismaIp(antes.ip, ahora.ip) },
  ];
  if (ahora.antena_ip && ahora.antena_mac) {
    arp.push({
      ip: ahora.antena_ip,
      mac: ahora.antena_mac,
      interfaz: ahora.nodo_nap,
      comentario: `${cliente.name} (ANTENA)`,
      actualizar: mismaIp(antes.antena_ip, ahora.antena_ip),
    });
  }
  const megas = megasDePlan(servicio.service);
  const cola =
    megas && (await colaPermitida(ahora.core, ahora.ip))
      ? { nombre: nombreCola(cliente, servicio), ip: ahora.ip, megas, mac: ahora.mac, cliente: cliente.name }
      : null;

  await OrdenPuente.create({
    tipo: "poner_cliente",
    core: ahora.core,
    ip: ahora.ip,
    autor,
    clienteId: cliente._id,
    datos: { arp, cola },
  });
  textos.push(`ARP ${arp.map((a) => a.ip).join(", ")}${cola ? ` y cola ${cola.megas}M` : ""} en ${ahora.core}`);

  return `MikroTik (pendiente en el puente): ${textos.join("; ")}`;
};

/* Cambio de plan: solo se actualiza la velocidad de la cola */
export const ordenarCambioDeCola = async (cliente, servicio, autor) => {
  const megas = megasDePlan(servicio.service);
  if (!servicio.ip || !servicio.core || !megas) return "";
  if (!(await colaPermitida(servicio.core, servicio.ip))) return "";

  const cola = { nombre: nombreCola(cliente, servicio), ip: servicio.ip, megas, mac: servicio.mac || null, cliente: cliente.name };
  await OrdenPuente.create({
    tipo: "poner_cliente",
    core: servicio.core,
    ip: servicio.ip,
    autor,
    clienteId: cliente._id,
    datos: { arp: [], cola },
  });
  return `MikroTik (pendiente en el puente): cola de ${servicio.ip} a ${megas}M en ${servicio.core}`;
};

/* Retiro: se borran el ARP (router y antena) y la cola */
export const ordenarRetiroDeRed = async (cliente, servicio, autor) => {
  const ips = [servicio.ip, servicio.antena_ip].filter(Boolean);
  if (!ips.length || !servicio.core) return "";

  await OrdenPuente.create({
    tipo: "quitar_cliente",
    core: servicio.core,
    ip: ips[0],
    autor,
    clienteId: cliente._id,
    datos: { ips, colaIp: servicio.ip || null, colaNombre: cliente.name },
  });
  return `MikroTik (pendiente en el puente): borrar ARP ${ips.join(", ")}${servicio.ip ? " y su cola" : ""} en ${servicio.core}`;
};
