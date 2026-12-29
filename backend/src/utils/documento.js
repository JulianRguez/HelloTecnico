/*
  NUIP (cédula) o NIT del cliente.
  - Solo dígitos, entre 7 y 12 (puntos, espacios y guiones se quitan).
  - Se rechazan números que no parecen reales:
      0000000, 111111111111   → todos los dígitos iguales
      0123456                 → empieza en 0
      123456789, 987654321    → seguidos hacia arriba o hacia abajo
      12345678 dentro del número (8 o más seguidos)
      70000000                → 7 o más dígitos iguales seguidos
      121212121, 123123123    → un mismo grupo repetido
      12345678 + 1, 1111112   → casi todo un mismo dígito (≤ 2 distintos en 8 o más)
  (Mismo archivo en backend y frontend.)
*/

export const limpiarDocumento = (texto) => String(texto ?? "").replace(/\D/g, "");

const esSeguido = (d, paso) => {
  for (let i = 1; i < d.length; i += 1) {
    if (Number(d[i - 1]) + paso !== Number(d[i])) return false;
  }
  return true;
};

const tieneSeguidos = (d, largo) => {
  for (let i = 0; i + largo <= d.length; i += 1) {
    const trozo = d.slice(i, i + largo);
    if (esSeguido(trozo, 1) || esSeguido(trozo, -1)) return true;
  }
  return false;
};

const esGrupoRepetido = (d) => {
  for (let largo = 1; largo <= d.length / 2; largo += 1) {
    if (d.length % largo !== 0) continue;
    if (d.slice(0, largo).repeat(d.length / largo) === d) return true;
  }
  return false;
};

/* Devuelve "" si el documento es válido, o el mensaje de error */
export const errorDocumento = (texto) => {
  const d = limpiarDocumento(texto);
  if (!d) return "Escriba el NUIP o NIT";
  if (d.length < 7 || d.length > 12) return "El NUIP o NIT debe tener entre 7 y 12 dígitos";
  if (d[0] === "0") return "El NUIP o NIT no puede empezar en 0";
  if (esGrupoRepetido(d)) return "El NUIP o NIT no es válido (números repetidos)";
  if (/(\d)\1{6}/.test(d)) return "El NUIP o NIT no es válido (demasiados dígitos iguales seguidos)";
  if (tieneSeguidos(d, Math.min(d.length, 8))) return "El NUIP o NIT no es válido (números seguidos)";
  if (d.length >= 8 && new Set(d).size <= 2) return "El NUIP o NIT no es válido (casi todos los dígitos iguales)";
  return "";
};

/* Para mostrar: 1036123456 → 1.036.123.456 */
export const formatoDocumento = (texto) => {
  const d = limpiarDocumento(texto);
  return d ? d.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "";
};
