import mongoose from "mongoose";

const tareaSchema = new mongoose.Schema(
  {
    doc: {
      type: Number,
      required: false
    },

    // Cliente y servicio a los que pertenece la tarea.
    // Los datos de abajo (cliente, dirección, zona, teléfonos, IP, plan,
    // debe/valor) se llenan desde el cliente y se muestran en vivo.
    clienteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Cliente",
      default: null
    },

    servicioId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },

    // Cobro que el técnico debe recoger (ej: costo de instalación)
    otroCobro: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },

    // "Pedir IP": el técnico (con esta tarea como #1) pide a Soporte
    // los datos de red. Soporte los llena en un modal obligatorio.
    solicitudIp: {
      estado: { type: String, enum: [null, "Pendiente", "Resuelta"], default: null },
      tecnico: { type: String, default: "" },
      // Respuesta del técnico a "¿A qué nodo se debe agregar?"
      nota: { type: String, default: "", trim: true, maxlength: 50 },
      // MAC que envía el técnico (router y, en ANTENA, la antena)
      mac: { type: String, default: "" },
      antena_mac: { type: String, default: "" },
      fecha: { type: Date, default: null },
      resueltaPor: { type: String, default: "" },
      // Nota de Soporte para el técnico (ej: "la clave de la sectorial es ...").
      // Es temporal: vive con la tarea y se va cuando la tarea se cierra.
      respuesta: { type: String, default: "", trim: true, maxlength: 100 },
      fechaResuelta: { type: Date, default: null }
    },

    // Traslado: dirección a la que se pasa el servicio. Al quedar
    // "Realizado" reemplaza la dirección del servicio.
    direccionNueva: {
      type: String,
      default: "",
      trim: true,
      maxlength: 32
    },

    cliente: {
      type: String,
      required: true,
      trim: true
    },

    estado: {
      type: String,
      required: true,
      enum: [
        "Pendiente",
        "Realizado",
        "Cancelado",
        "Pospuesto",
        "Cerrado"
      ],
      default: "Pendiente"
    },

    accion: {
      type: String,
      required: true,
      enum: [
        "Instalacion",
        "Traslado",
        "Revision",
        "Reconexion",
        "Retiro equipos",
        "Cableado interno",
        "Repetidor",
        "Viabilidad",
        "Cambio equipo",
        "Cambio cable"
      ]
    },

    direccion: {
      type: String,
      default: "",
      trim: true
    },

    // Zona del catálogo de red (la del servicio del cliente)
    zona: {
      type: String,
      default: "",
      trim: true
    },

    telefono: {
  type: String,
  required: false,
  minlength: 7,
  maxlength: 15
    },

    telefono2: {
      type: String,
      required: false,
      minlength: 7,
      maxlength: 15
    },

    ip: {
  type: String,
  required: false,
  default: null,
  trim: true,
  match: [
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/,
    "La IP debe tener un formato IPv4 válido"
  ]
    },

    ip2: {
      type: String,
      required: false,
      default: null,
      trim: true,
      match: [
        /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/,
        "La IP2 debe tener un formato IPv4 válido"
      ]
    },

    instalacion: {
      type: String,
      required: true,
      enum: [
        "Utp",
        "Fibra óptica",
        "Radio enlace"
      ]
    },

    plan: {
      type: String,
  required: false,
  default: "",
      trim: true
    },

    solicitud: {
      type: Date,
      required: true
    },

    vence: {
      type: Date,
      required: true
    },

    debe: {
      type: Boolean,
      default: false
    },

    valor: {
      type: Number,
      default: 0
    },

    detalle: {
      type: String,
      default: "",
      trim: true
    },

    historial: {
      type: [String],
      default: []
    },

    grupo: {
      type: [
        {
          nombre: {
            type: String,
            trim: true
          },
          telefono: {
            type: String,
            trim: true
          },
          ip: {
            type: String,
            trim: true
          },
          realizado: {
          type: Boolean,
          default: false
          }
        }
      ],
      default: []
    },

    tecnico: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Usuario",
      default: null,
    },

        ordenTecnico: {
      type: Number,
      default: null,
    },

    marcado: {
      type: Boolean,
      default: false,
    },

    // true cuando el técnico copió el teléfono (ya llamó al cliente)
    llamado: {
      type: Boolean,
      default: false,
    },

    creador: {
      type: String,
      default: "",
      trim: true,
    },
  },
  {
    timestamps: true
  }
);

/*
  Índice para las consultas del técnico.

  Permite buscar rápidamente:
  - tareas de un técnico
  - solamente pendientes
  - ordenadas por vence
*/
tareaSchema.index({
  tecnico: 1,
  estado: 1,
  vence: 1
});

/*
  Índice para el listado general de tareas.
*/
tareaSchema.index({
  estado: 1,
  accion: 1,
  vence: 1
});

/*
  Índice para las tareas de un cliente.
*/
tareaSchema.index({
  clienteId: 1,
  estado: 1
});

const Tarea = mongoose.model("Tarea", tareaSchema);

export default Tarea;