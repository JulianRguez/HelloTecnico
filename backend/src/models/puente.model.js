import mongoose from "mongoose";

/*
  ============================================================
  PUENTE CON LOS MIKROTIK
  ============================================================
  - ArpCore:   última lectura del ARP de cada Core (la envía el puente).
  - IpSistema: IP que el admin marcó como "del sistema" (equipos de la
               red, no de clientes). Siguen en la lista, pero en gris.
  - OrdenPuente: lo que la página le pide al puente (leer ARP,
               suspender una IP, poner o quitar un cliente: ARP + cola).
               El puente las recoge en orden y responde.
  ============================================================
*/

const entradaArpSchema = new mongoose.Schema(
  {
    ip: { type: String, default: "" },
    mac: { type: String, default: "" },
    interfaz: { type: String, default: "" },
    comentario: { type: String, default: "" },
    deshabilitada: { type: Boolean, default: false },
  },
  { _id: false }
);

const arpCoreSchema = new mongoose.Schema(
  {
    core: { type: String, required: true, unique: true }, // nombre en HelloTecnico (ej: Stafe_Core1)
    fecha: { type: Date, default: null },
    entradas: { type: [entradaArpSchema], default: [] },
    // IP → Addresses: la IP de cada interface (nodo), ej. 172.21.12.1/24
    direcciones: {
      type: [new mongoose.Schema({ interfaz: String, address: String }, { _id: false })],
      default: [],
    },
  },
  { versionKey: false }
);

const ipSistemaSchema = new mongoose.Schema(
  {
    core: { type: String, required: true },
    ip: { type: String, required: true },
    nota: { type: String, default: "", trim: true, maxlength: 60 },
    autor: { type: String, default: "" },
    fecha: { type: Date, default: Date.now },
  },
  { versionKey: false }
);
ipSistemaSchema.index({ core: 1, ip: 1 }, { unique: true });

const ordenPuenteSchema = new mongoose.Schema(
  {
    tipo: {
      type: String,
      enum: ["leer_arp", "suspender_ip", "poner_cliente", "quitar_cliente"],
      required: true,
    },
    core: { type: String, required: true },
    ip: { type: String, default: "" },
    estado: { type: String, enum: ["Pendiente", "Hecha", "Error"], default: "Pendiente" },
    mensaje: { type: String, default: "" },
    autor: { type: String, default: "" },
    // poner_cliente: { arp: [{ ip, mac, interfaz, comentario, actualizar }], cola: { nombre, ip, megas } }
    // quitar_cliente: { ips: [...], colaIp }
    datos: { type: mongoose.Schema.Types.Mixed, default: null },
    clienteId: { type: mongoose.Schema.Types.ObjectId, default: null },
    creada: { type: Date, default: Date.now },
    hecha: { type: Date, default: null },
  },
  { versionKey: false }
);

export const ArpCore = mongoose.model("ArpCore", arpCoreSchema, "arp_cores");
export const IpSistema = mongoose.model("IpSistema", ipSistemaSchema, "ips_sistema");
export const OrdenPuente = mongoose.model("OrdenPuente", ordenPuenteSchema, "ordenes_puente");
