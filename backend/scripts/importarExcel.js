/*
  ============================================================
  IMPORTAR CLIENTES DESDE EL EXCEL
  ------------------------------------------------------------
  Uso (desde la carpeta backend):

    npm run importar -- "C:\ruta\core1.xlsx"            → ENSAYO: revisa y muestra el reporte, no guarda nada
    npm run importar -- "C:\ruta\core1.xlsx" --guardar  → guarda (solo si el ensayo no tiene errores)
    npm run importar -- --deshacer LOTE                 → borra los clientes de ese lote (si no tienen pagos)

  Reglas acordadas:
  - Una fila por servicio. Filas con el mismo nombre = mismo cliente con varios servicios.
  - Filas de equipos del nodo ("=== PESCADOR ===", sin plan) no se cargan:
    sus IP salen en "IP sin cliente" para marcarlas como del sistema.
  - Columnas de periodos ("26-11-2026 a 25-12-2026"): el valor es lo que
    debe de ese mes. Cada valor > 0 queda como una factura por pagar.
  - La plataforma factura desde el 26 siguiente al último periodo del Excel.
  - "Service invoicing from" no se usa. "Note" es la zona: la dirección queda vacía.
  - Estado: ACTIVO, SUSPENDIDO o RETIRADO (suspendido/retirado al cierre del último periodo).
  - Sin NUIP/NIT: queda vacío para completarlo en la ficha.
  - Municipio, Core y Nodo deben existir en el catálogo de red; la zona sale del catálogo.
  ============================================================
*/

import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import Cliente from "../src/models/cliente.model.js";
import { formatearPlan } from "../src/utils/plan.js";
import { validarUbicacion } from "../src/utils/red.js";
import { sumarDias } from "../src/utils/facturacion.js";

dotenv.config();

const REGEX_IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const REGEX_MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const REGEX_PERIODO = /^(\d{2})-(\d{2})-(\d{4})\s+a\s+(\d{2})-(\d{2})-(\d{4})$/;

/* ---------------------- Lectura ---------------------- */

const textoCelda = (valor) => {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "object") {
    if (valor.richText) return valor.richText.map((t) => t.text).join("").trim();
    if (valor.text !== undefined) return String(valor.text).trim();
    if (valor.result !== undefined) return textoCelda(valor.result);
    if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  }
  return String(valor).trim();
};

const normal = (t) =>
  String(t || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();

// "47.000", "47,000", 47000 → 47000. Vacío → null
const leerValor = (crudo) => {
  if (typeof crudo === "number") return Math.round(crudo);
  const t = textoCelda(crudo).replace(/\$/g, "").replace(/\s/g, "");
  if (!t) return null;
  if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(t)) return NaN;
  return Number(t.replace(/[.,]/g, ""));
};

const leerExcel = async (archivo) => {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.readFile(archivo);
  const hoja = libro.worksheets[0];

  const encabezados = [];
  hoja.getRow(1).eachCell({ includeEmpty: true }, (celda, col) => {
    encabezados[col] = textoCelda(celda.value);
  });

  const filas = [];
  hoja.eachRow({ includeEmpty: false }, (fila, numero) => {
    if (numero === 1) return;
    const datos = { _fila: numero };
    encabezados.forEach((nombre, col) => {
      if (nombre) datos[nombre] = fila.getCell(col).value;
    });
    filas.push(datos);
  });

  return { encabezados: encabezados.filter(Boolean), filas };
};

/* Busca la columna por el comienzo de su nombre (sin tildes ni mayúsculas) */
const columna = (encabezados, ...nombres) =>
  encabezados.find((e) => nombres.some((n) => normal(e).startsWith(normal(n)))) || null;

/* ---------------------- Revisión ---------------------- */

const revisar = async (archivo, lote) => {
  const { encabezados, filas } = await leerExcel(archivo);

  const C = {
    first: columna(encabezados, "First name"),
    last: columna(encabezados, "Last name"),
    company: columna(encabezados, "Company name"),
    name: columna(encabezados, "Name"),
    phones: columna(encabezados, "Phones"),
    city: columna(encabezados, "City"),
    service: columna(encabezados, "Service ("),
    plan: encabezados.find((e) => normal(e) === "SERVICE") || null,
    precio: columna(encabezados, "Service individual price"),
    estado: columna(encabezados, "Estado"),
    taxName: columna(encabezados, "Service tax name"),
    taxRate: columna(encabezados, "Service tax rate"),
    router: columna(encabezados, "Router"),
    mac: columna(encabezados, "MAC"),
    ip: columna(encabezados, "IP"),
    puerto: columna(encabezados, "Puerto"),
    contrasena: columna(encabezados, "Contrasena", "Contraseña"),
    nodo: columna(encabezados, "Nodo"),
    core: columna(encabezados, "Core"),
    zona: columna(encabezados, "Zona"),
    tipo: columna(encabezados, "Tipo de Conexion"),
    fe: columna(encabezados, "Factura Electronica"),
    antenaRef: columna(encabezados, "Antena_Ref"),
    antenaIp: columna(encabezados, "Antena_IP"),
    antenaMac: columna(encabezados, "Antena_MAC"),
    antenaPuerto: columna(encabezados, "Antena_Puerto"),
    antenaClave: columna(encabezados, "Antena_Contrasena", "Antena_Contraseña"),
  };

  const errores = [];
  const avisos = [];
  const faltan = ["first", "last", "company", "phones", "city", "plan", "precio", "estado", "ip", "nodo", "core"]
    .filter((k) => !C[k]);
  if (faltan.length) {
    errores.push(`Faltan columnas en el Excel: ${faltan.join(", ")}`);
    return { errores, avisos, clientes: [], equipos: [], periodos: [] };
  }

  // Columnas de periodos, en orden
  const periodos = encabezados
    .map((e) => {
      const m = e.trim().match(REGEX_PERIODO);
      if (!m) return null;
      return { columna: e, desde: `${m[3]}-${m[2]}-${m[1]}`, hasta: `${m[6]}-${m[5]}-${m[4]}` };
    })
    .filter(Boolean)
    .sort((a, b) => a.desde.localeCompare(b.desde));

  if (periodos.length === 0) errores.push("No se encontraron columnas de periodos (ej: 26-11-2026 a 25-12-2026)");
  const ultimoHasta = periodos.at(-1)?.hasta;
  const facturaDesde = ultimoHasta ? sumarDias(ultimoHasta, 1) : null;

  const v = (fila, k) => (C[k] ? textoCelda(fila[C[k]]) : "");
  const porNombre = new Map();
  const equipos = [];
  const ipsArchivo = new Map(); // ip → "fila N (nombre)"
  const filasConError = new Set();

  for (const fila of filas) {
    const n = fila._fila;
    const nombreFila = v(fila, "name") || `${v(fila, "first")} ${v(fila, "last")}`.trim() || v(fila, "company");
    const donde = `Fila ${n} (${nombreFila || "sin nombre"})`;
    const err = (m) => {
      errores.push(`${donde}: ${m}`);
      filasConError.add(n);
    };
    const aviso = (m) => avisos.push(`${donde}: ${m}`);

    // Fila vacía
    if (!nombreFila && !v(fila, "ip") && !v(fila, "plan")) continue;

    // Equipo del nodo: no es cliente
    if (nombreFila.startsWith("===") || (!v(fila, "plan") && !v(fila, "first") && !v(fila, "last"))) {
      equipos.push(`${nombreFila} · ${v(fila, "router")} · ${v(fila, "ip") || "sin IP"}`);
      continue;
    }

    /* --- Cliente --- */
    const company = v(fila, "company").toUpperCase();
    const first = company ? "" : v(fila, "first").toUpperCase();
    const last = company ? "" : v(fila, "last").toUpperCase();
    if (!company && (!first || !last)) err("falta nombre o apellido (o el nombre de la empresa)");
    if (/\d/.test(first + last)) err("el nombre o apellido tiene números");
    if (first.length > 32 || last.length > 32 || company.length > 32) err("nombre de máximo 32 caracteres por campo");
    const nombre = company || `${first} ${last}`.replace(/\s+/g, " ").trim();

    const telefonos = [
      ...new Set(
        v(fila, "phones")
          .split(/[,;/]+/)
          .map((t) => t.replace(/\D/g, ""))
          .filter(Boolean)
      ),
    ];
    for (const t of telefonos) if (!/^\d{7,10}$/.test(t)) err(`teléfono ${t} no válido (7 a 10 dígitos)`);
    if (telefonos.length === 0) aviso("sin teléfono");

    /* --- Servicio --- */
    const plan = formatearPlan(v(fila, "plan"));
    if (!plan) err(`plan "${v(fila, "plan")}" no se entiende (debe traer las megas)`);

    const precio = leerValor(fila[C.precio]);
    if (!(precio > 0)) err(`valor del plan "${v(fila, "precio")}" no válido`);

    const estado = normal(v(fila, "estado"));
    if (!["ACTIVO", "SUSPENDIDO", "RETIRADO"].includes(estado)) err(`estado "${v(fila, "estado")}" no válido (ACTIVO, SUSPENDIDO o RETIRADO)`);

    const city = normal(v(fila, "city"));
    const core = v(fila, "core");
    const nodo = v(fila, "nodo");
    const ubic = validarUbicacion({ city, core, nodo_nap: nodo });
    if (!ubic.ok) err(ubic.mensaje);
    else if (v(fila, "zona") && normal(v(fila, "zona")) !== normal(ubic.zona)) {
      aviso(`zona "${v(fila, "zona")}" distinta a la del catálogo (${ubic.zona}); queda la del catálogo`);
    }

    // Tipo de conexión
    const tipoTexto = normal(v(fila, "tipo"));
    let tipo = "";
    if (tipoTexto.includes("FIBRA")) tipo = "FIBRA";
    else if (tipoTexto.includes("ANTENA")) tipo = "ANTENA";
    else if (tipoTexto.includes("UTP")) tipo = "UTP";
    else if (tipoTexto) err(`tipo de conexión "${v(fila, "tipo")}" no válido (UTP, FIBRA o ANTENA)`);
    else aviso("sin tipo de conexión");

    // Router
    const ip = v(fila, "ip");
    const mac = v(fila, "mac").toUpperCase().replace(/-/g, ":");
    if (!ip) aviso("sin IP del router");
    else if (!REGEX_IPV4.test(ip)) err(`IP del router ${ip} no válida`);
    if (mac && !REGEX_MAC.test(mac)) err(`MAC del router ${mac} no válida`);
    if (!mac) aviso("sin MAC del router");

    const leerPuerto = (texto, de) => {
      if (!texto) return { puerto: null, sin: false };
      if (/^0+$/.test(texto)) return { puerto: null, sin: true };
      const p = Number(texto);
      if (!Number.isInteger(p) || p < 0 || p > 65535) {
        err(`puerto ${de} "${texto}" no válido`);
        return { puerto: null, sin: false };
      }
      return { puerto: p, sin: false };
    };
    const puerto = leerPuerto(v(fila, "puerto"), "del router");

    // Antena
    const antenaIp = tipo === "ANTENA" ? v(fila, "antenaIp") : "";
    const antenaMac = tipo === "ANTENA" ? v(fila, "antenaMac").toUpperCase().replace(/-/g, ":") : "";
    if (tipo === "ANTENA") {
      if (!antenaIp) aviso("es ANTENA pero no tiene IP de la antena");
      else if (!REGEX_IPV4.test(antenaIp)) err(`IP de la antena ${antenaIp} no válida`);
      if (antenaMac && !REGEX_MAC.test(antenaMac)) err(`MAC de la antena ${antenaMac} no válida`);
      if (antenaIp && antenaIp === ip) err("la IP de la antena es la misma del router");
    }
    const antenaPuerto = tipo === "ANTENA" ? leerPuerto(v(fila, "antenaPuerto"), "de la antena") : { puerto: null, sin: false };

    // IP repetidas dentro del Excel (no cuenta si el servicio está retirado)
    if (estado !== "RETIRADO") {
      for (const x of [ip, antenaIp].filter(Boolean)) {
        if (ipsArchivo.has(x)) err(`la IP ${x} también está en ${ipsArchivo.get(x)}`);
        else ipsArchivo.set(x, donde);
      }
    }

    // Impuesto
    const taxName = v(fila, "taxName").toUpperCase();
    const taxRate = Number(v(fila, "taxRate").replace(",", ".").replace("%", "")) || 0;
    if (taxRate < 0 || taxRate > 99.9) err(`tasa de impuesto "${v(fila, "taxRate")}" no válida`);
    const tasa = taxName === "IVA" && !taxRate ? 19 : taxRate;

    // Deuda por periodos
    const facturas = [];
    let primerPeriodo = null;
    for (const p of periodos) {
      const crudo = fila[p.columna];
      const valor = leerValor(crudo);
      if (valor === null) continue;
      if (Number.isNaN(valor)) {
        err(`valor "${textoCelda(crudo)}" del periodo ${p.columna} no se entiende`);
        continue;
      }
      primerPeriodo = primerPeriodo || p.desde;
      if (valor === 0) continue;
      if (valor < 1000) err(`valor ${valor} del periodo ${p.columna} parece mal escrito (¿${valor}.000?)`);
      if (precio > 0 && valor !== precio && valor !== Math.round(precio * (1 + tasa / 100))) {
        aviso(`debe ${valor} en ${p.columna} y el plan vale ${precio}`);
      }
      const subtotal = Math.round(valor / (1 + tasa / 100));
      facturas.push({
        desde: p.desde,
        hasta: p.hasta,
        dias: null,
        subtotal,
        impuesto: valor - subtotal,
        total: valor,
        abonado: 0,
        pagada: false,
      });
    }

    const servicio = {
      service: plan,
      service_individual_price: precio > 0 ? precio : 0,
      service_active_from: primerPeriodo || periodos.at(-1)?.desde || facturaDesde,
      service_invoicing_from: facturaDesde,
      billing_suspended: estado === "ACTIVO" ? null : ultimoHasta,
      retirado: estado === "RETIRADO" ? ultimoHasta : null,
      service_tax_name: taxName,
      service_tax_rate_1: tasa,
      router: v(fila, "router").slice(0, 32),
      mac: mac || null,
      ip: ip || null,
      puerto: puerto.puerto,
      sin_puerto: puerto.sin,
      contrasena: v(fila, "contrasena").slice(0, 32),
      note: "",
      city,
      country: "Colombia",
      nodo_nap: nodo,
      core,
      zona: ubic.ok ? ubic.zona : v(fila, "zona"),
      tipo_de_conexion: tipo,
      factura_electronica: ["1", "SI", "SÍ", "TRUE"].includes(normal(v(fila, "fe"))),
      antena_ref: tipo === "ANTENA" ? v(fila, "antenaRef").slice(0, 32) : "",
      antena_ip: antenaIp || null,
      antena_mac: antenaMac || null,
      antena_puerto: antenaPuerto.puerto,
      antena_sin_puerto: antenaPuerto.sin,
      antena_contrasena: tipo === "ANTENA" ? v(fila, "antenaClave").slice(0, 32) : "",
      facturas_cerradas: facturas,
      _fila: n,
      _estado: estado,
    };

    if (!porNombre.has(nombre)) {
      porNombre.set(nombre, { nombre, first, last, company, telefonos: [], servicios: [], filas: [] });
    }
    const c = porNombre.get(nombre);
    c.telefonos = [...new Set([...c.telefonos, ...telefonos])];
    c.servicios.push(servicio);
    c.filas.push(n);
  }

  const clientes = [...porNombre.values()];

  for (const c of clientes) {
    if (c.servicios.length > 1) {
      avisos.push(`${c.nombre}: ${c.servicios.length} servicios (filas ${c.filas.join(", ")}). Revise que sea la misma persona`);
    }
  }

  // Revisión contra la base de datos
  if (mongoose.connection.readyState === 1) {
    const nombres = clientes.map((c) => c.nombre);
    const existentes = await Cliente.find({ name: { $in: nombres } }).select("name");
    for (const e of existentes) errores.push(`${e.name}: ya existe en la plataforma`);

    const ips = [...ipsArchivo.keys()];
    const conIp = await Cliente.find({
      $or: [{ "services.ip": { $in: ips } }, { "services.antena_ip": { $in: ips } }],
    }).select("name services.ip services.antena_ip services.retirado");
    for (const otro of conIp) {
      for (const s of otro.services) {
        if (s.retirado) continue;
        for (const x of [s.ip, s.antena_ip]) {
          if (x && ipsArchivo.has(x)) errores.push(`${ipsArchivo.get(x)}: la IP ${x} ya la tiene ${otro.name} en la plataforma`);
        }
      }
    }
  }

  // Validación final con el modelo (lo mismo que se revisa al guardar)
  for (const c of clientes) {
    if (c.filas.some((f) => filasConError.has(f))) continue; // ya tiene sus errores
    const doc = armarDocumento(c, lote);
    try {
      await doc.validate();
    } catch (e) {
      const detalle = Object.values(e.errors || {}).map((x) => x.message).join("; ") || e.message;
      errores.push(`${c.nombre} (filas ${c.filas.join(", ")}): ${detalle}`);
    }
  }

  return { errores, avisos, clientes, equipos, periodos, facturaDesde };
};

const fechaHora = () =>
  new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 16).replace("T", " ");

const armarDocumento = (c, lote) => {
  const doc = new Cliente({
    first_name: c.first,
    last_name: c.last,
    company_name: c.company,
    phones: c.telefonos,
    documento: "",
  });
  for (const s of c.servicios) {
    const { _fila, _estado, ...datos } = s;
    doc.services.push(datos);
  }
  const deuda = c.servicios.reduce((t, s) => t + s.facturas_cerradas.reduce((x, f) => x + f.total, 0), 0);
  doc.processes.push(
    `${fechaHora()} - Soporte: Importación - Importado del Excel (lote ${lote}, filas ${c.filas.join(", ")}). ` +
      `Estado: ${c.servicios.map((s) => s._estado).join(", ")}. Deuda al importar: $ ${deuda.toLocaleString("es-CO")}`
  );
  return doc;
};

/* ---------------------- Reporte ---------------------- */

const pesos = (n) => `$ ${Math.round(n).toLocaleString("es-CO")}`;

const reporte = (r, archivo, lote) => {
  const lineas = [];
  const servicios = r.clientes.flatMap((c) => c.servicios);
  const deuda = servicios.reduce((t, s) => t + s.facturas_cerradas.reduce((x, f) => x + f.total, 0), 0);
  const porEstado = (e) => servicios.filter((s) => s._estado === e).length;

  lineas.push(`IMPORTACIÓN: ${path.basename(archivo)}  (lote ${lote})`);
  lineas.push(`Periodos del Excel: ${r.periodos.map((p) => p.columna).join(" | ")}`);
  lineas.push(`La plataforma factura desde: ${r.facturaDesde}`);
  lineas.push("");
  lineas.push(`Clientes: ${r.clientes.length}   Servicios: ${servicios.length}`);
  lineas.push(`  Activos: ${porEstado("ACTIVO")}   Suspendidos: ${porEstado("SUSPENDIDO")}   Retirados: ${porEstado("RETIRADO")}`);
  lineas.push(`  Con deuda: ${servicios.filter((s) => s.facturas_cerradas.length).length}   Deuda total: ${pesos(deuda)}`);
  lineas.push(`Filas de equipos (no se cargan, salen en "IP sin cliente"): ${r.equipos.length}`);
  for (const e of r.equipos) lineas.push(`  - ${e}`);
  lineas.push("");
  lineas.push(`ERRORES (${r.errores.length}) — hay que corregirlos en el Excel:`);
  for (const e of r.errores) lineas.push(`  ✗ ${e}`);
  lineas.push("");
  lineas.push(`AVISOS (${r.avisos.length}) — no impiden guardar, revíselos:`);
  for (const a of r.avisos) lineas.push(`  ! ${a}`);
  return lineas.join("\n");
};

/* ---------------------- Programa ---------------------- */

const main = async () => {
  const args = process.argv.slice(2);
  const guardar = args.includes("--guardar");
  const iDeshacer = args.indexOf("--deshacer");

  // --sin-base: solo revisa el Excel, sin conectarse (pruebas)
  const sinBase = args.includes("--sin-base");
  if (!sinBase) {
    if (!process.env.MONGODB_URI) throw new Error("Falta MONGODB_URI en el archivo .env del backend");
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  }

  if (iDeshacer >= 0) {
    const lote = args[iDeshacer + 1];
    if (!lote) throw new Error("Escriba el lote: npm run importar -- --deshacer LOTE");
    const marca = `Importado del Excel (lote ${lote},`;
    const del = await Cliente.find({ "processes.0": { $regex: marca.replace(/[()]/g, "\\$&") } });
    const conPagos = del.filter(
      (c) => c.services.some((s) => s.payments.length || s.facturas_cerradas.some((f) => f.abonado > 0)) || c.other_charges.length
    );
    const borrar = del.filter((c) => !conPagos.includes(c));
    await Cliente.deleteMany({ _id: { $in: borrar.map((c) => c._id) } });
    console.log(`Lote ${lote}: ${borrar.length} cliente(s) borrados.`);
    if (conPagos.length) console.log(`No se borraron ${conPagos.length} porque ya tienen pagos o cobros: ${conPagos.map((c) => c.name).join(", ")}`);
    return;
  }

  const archivo = args.find((a) => !a.startsWith("--"));
  if (!archivo) throw new Error('Escriba la ruta del Excel: npm run importar -- "C:\\ruta\\archivo.xlsx"');
  if (!fs.existsSync(archivo)) throw new Error(`No existe el archivo ${archivo}`);

  const lote = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const r = await revisar(archivo, lote);
  const texto = reporte(r, archivo, lote);

  const salida = path.join(path.dirname(archivo), `reporte-importacion-${lote}.txt`);
  fs.writeFileSync(salida, texto, "utf8");
  console.log(texto);
  console.log(`\nReporte guardado en: ${salida}`);

  if (!guardar || sinBase) {
    console.log("\nENSAYO: no se guardó nada. Si está bien, repita con --guardar");
    return;
  }
  if (r.errores.length) {
    console.log("\nNO SE GUARDÓ: corrija los errores y repita.");
    process.exitCode = 1;
    return;
  }

  let guardados = 0;
  for (const c of r.clientes) {
    await armarDocumento(c, lote).save();
    guardados += 1;
  }
  console.log(`\nGUARDADO: ${guardados} cliente(s). Lote ${lote}.`);
  console.log(`Para deshacer esta carga: npm run importar -- --deshacer ${lote}`);
};

main()
  .catch((e) => {
    console.error("Error:", e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
