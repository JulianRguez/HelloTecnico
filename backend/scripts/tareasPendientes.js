/*
  LISTA DE TAREAS PENDIENTES (para pasarla por WhatsApp)
  Uso (desde la carpeta backend):  npm run tareas-pendientes
  Una línea por tarea (Pendiente y Pospuesto), agrupadas por técnico y
  ordenadas por zona y fecha de vencimiento. Se muestra en la consola y
  se guarda en backend/tareas-pendientes.txt (para WhatsApp) y en
  backend/tareas-pendientes.xlsx (una columna por dato, para Excel).
  No cambia nada.
*/
import fs from "fs";
import dotenv from "dotenv";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import Tarea from "../src/models/tarea.model.js";
import Usuario from "../src/models/usuario.model.js";

dotenv.config();

const fecha = (d) =>
  d ? new Date(d).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit" }) : "";

const pesos = (n) => `$${Math.round(n || 0).toLocaleString("es-CO")}`;

const linea = (t, i) => {
  const partes = [
    `${i}. *${String(t.accion).toUpperCase()}*`,
    t.cliente,
    [t.telefono, t.telefono2].filter(Boolean).join(" / "),
    t.direccion,
    t.zona,
    [t.ip, t.ip2].filter(Boolean).map((ip) => `IP ${ip}`).join(" / "),
    t.plan,
    t.debe || t.valor ? `Cobrar ${pesos(t.valor)}` : "",
    `Vence ${fecha(t.vence)}`,
    t.estado === "Pospuesto" ? "POSPUESTO" : "",
    t.detalle ? `Detalle: ${t.detalle}` : "",
  ];
  const grupo = (t.grupo || []).filter((g) => !g.realizado);
  if (grupo.length) {
    partes.push(`Con: ${grupo.map((g) => [g.nombre, g.telefono, g.ip].filter(Boolean).join(" ")).join("; ")}`);
  }
  return partes.filter((p) => String(p || "").trim()).join(" · ");
};

const main = async () => {
  if (!process.env.MONGODB_URI) throw new Error("Falta MONGODB_URI en el archivo .env del backend");
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });

  const tareas = await Tarea.find({ estado: { $in: ["Pendiente", "Pospuesto"] } }).lean();
  const usuarios = await Usuario.find({}, { nombre: 1 }).lean();
  const nombreDe = Object.fromEntries(usuarios.map((u) => [String(u._id), u.nombre]));

  const grupos = new Map();
  for (const t of tareas) {
    const tecnico = t.tecnico ? nombreDe[String(t.tecnico)] || "Técnico" : "SIN ASIGNAR";
    if (!grupos.has(tecnico)) grupos.set(tecnico, []);
    grupos.get(tecnico).push(t);
  }

  const salida = [`TAREAS PENDIENTES · ${new Date().toLocaleString("es-CO", { timeZone: "America/Bogota" })} · Total: ${tareas.length}`];
  const orden = [...grupos.keys()].sort((a, b) => (a === "SIN ASIGNAR") - (b === "SIN ASIGNAR") || a.localeCompare(b));
  for (const tecnico of orden) {
    const lista = grupos
      .get(tecnico)
      .sort((a, b) => String(a.zona).localeCompare(String(b.zona)) || new Date(a.vence) - new Date(b.vence));
    salida.push("", `*${tecnico}* (${lista.length})`);
    lista.forEach((t, i) => salida.push(linea(t, i + 1)));
  }

  const texto = salida.join("\n");
  fs.writeFileSync("tareas-pendientes.txt", texto, "utf8");
  console.log(texto);

  // Excel: una fila por tarea, una columna por dato
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet("Tareas pendientes", { views: [{ state: "frozen", ySplit: 1 }] });
  hoja.columns = [
    { header: "Técnico", key: "tecnico", width: 14 },
    { header: "#", key: "n", width: 5 },
    { header: "Acción", key: "accion", width: 16 },
    { header: "Estado", key: "estado", width: 11 },
    { header: "Cliente", key: "cliente", width: 34 },
    { header: "Teléfono", key: "telefono", width: 13 },
    { header: "Teléfono 2", key: "telefono2", width: 13 },
    { header: "Dirección", key: "direccion", width: 38 },
    { header: "Zona", key: "zona", width: 14 },
    { header: "IP", key: "ip", width: 14 },
    { header: "IP 2", key: "ip2", width: 14 },
    { header: "Plan", key: "plan", width: 30 },
    { header: "Cobrar", key: "cobrar", width: 10 },
    { header: "Vence", key: "vence", width: 8 },
    { header: "Detalle", key: "detalle", width: 38 },
    { header: "Agrupados con", key: "con", width: 60 },
  ];
  for (const tecnico of orden) {
    grupos.get(tecnico).forEach((t, i) => {
      const fila = hoja.addRow({
        tecnico,
        n: i + 1,
        accion: String(t.accion).toUpperCase(),
        estado: t.estado,
        cliente: t.cliente,
        telefono: t.telefono || "",
        telefono2: t.telefono2 || "",
        direccion: t.direccion || "",
        zona: t.zona || "",
        ip: t.ip || "",
        ip2: t.ip2 || "",
        plan: t.plan || "",
        cobrar: t.debe || t.valor ? pesos(t.valor) : "",
        vence: fecha(t.vence),
        detalle: t.detalle || "",
        con: (t.grupo || [])
          .filter((g) => !g.realizado)
          .map((g) => [g.nombre, g.telefono, g.ip].filter(Boolean).join(" "))
          .join("; "),
      });
      if (t.estado === "Pospuesto") fila.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
    });
  }
  const encabezado = hoja.getRow(1);
  encabezado.font = { bold: true, color: { argb: "FFFFFFFF" } };
  encabezado.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
  hoja.autoFilter = { from: "A1", to: "P1" };
  await libro.xlsx.writeFile("tareas-pendientes.xlsx");

  console.log("\nGuardado en backend/tareas-pendientes.txt y backend/tareas-pendientes.xlsx");
};

main()
  .catch((e) => {
    console.error("Error:", e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
