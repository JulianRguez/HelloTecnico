import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";
import eventosRoutes from "./routes/eventos.routes.js";
import usuarioRoutes from "./routes/usuario.routes.js";
import tareaRoutes from "./routes/tarea.routes.js";
import clienteRoutes from "./routes/cliente.routes.js";
import reporteRoutes from "./routes/reporte.routes.js";
import cajaRoutes from "./routes/caja.routes.js";
import puenteRoutes from "./routes/puente.routes.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Obtener la ruta del proyecto
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Frontend compilado
const frontendPath = path.resolve(__dirname, "../../frontend/dist");

app.use(cors());
app.use(express.json({ limit: "20mb" })); // las copias de respaldo pueden ser grandes

// API
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    mensaje: "Backend funcionando"
  });
});

app.use("/api/usuarios", usuarioRoutes);
app.use("/api/tareas", tareaRoutes);
app.use("/api/clientes", clienteRoutes);
app.use("/api/reportes", reporteRoutes);
app.use("/api/cajas", cajaRoutes);
app.use("/api/puente", puenteRoutes); // programa puente con los MikroTik
app.use("/api/eventos", eventosRoutes);

// Servir frontend
app.use(express.static(frontendPath));

// Para las rutas de React
app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) {
    return next();
  }

  res.sendFile(path.join(frontendPath, "index.html"));
});

mongoose
  .connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000
  })
  .then(() => {
    console.log("MongoDB conectado correctamente");

    app.listen(PORT, () => {
      console.log(`Servidor ejecutándose en el puerto ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Error conectando a MongoDB:");
    console.error(error.message);
    process.exit(1);
  });