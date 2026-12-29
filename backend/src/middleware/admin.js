import Usuario from "../models/usuario.model.js";

/*
  Verifica la clave especial de administrador.
  El frontend la envía en el encabezado "x-clave-admin"
  (nunca en la URL).
*/
export const buscarAdmin = (clave) =>
  clave
    ? Usuario.findOne({ clave: String(clave).trim(), perfil: "admin" }).select("nombre")
    : null;

export const soloAdmin = async (req, res, next) => {
  try {
    const admin = await buscarAdmin(req.get("x-clave-admin"));

    if (!admin) {
      return res.status(401).json({ mensaje: "Clave de administrador incorrecta" });
    }

    req.admin = admin;
    next();
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudo verificar la clave", error: error.message });
  }
};
