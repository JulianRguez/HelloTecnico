/*
  Cambio del nombre de un cliente (botón "Datos").
  El nombre solo se puede cambiar de a una parte por vez:
  - una palabra distinta (Arturo -> Andres, Rodriguez -> Rodrigues)
  - una palabra quitada (Julian Arturo Rodriguez Carvajal -> Julian Rodriguez Carvajal)
  - una palabra agregada
  La idea es que no se cambie un nombre completo.
  (Mismo archivo en backend y frontend.)
*/

export const palabrasNombre = (texto) =>
  String(texto || "").toUpperCase().trim().split(/\s+/).filter(Boolean);

/* Nombre como se muestra: empresa, o nombre + apellido */
export const nombreDe = ({ first_name = "", last_name = "", company_name = "" } = {}) =>
  String(company_name || "").trim() || `${first_name || ""} ${last_name || ""}`.trim();

/* Cuántas palabras cambian (distintas, quitadas o agregadas) */
export const cambiosEnNombre = (antes, despues) => {
  const a = palabrasNombre(antes);
  const b = palabrasNombre(despues);
  let fila = b.map((_, j) => j + 1);
  fila.unshift(0);

  for (let i = 1; i <= a.length; i += 1) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j += 1) {
      nueva[j] = Math.min(
        fila[j] + 1, // quitada
        nueva[j - 1] + 1, // agregada
        fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1) // distinta
      );
    }
    fila = nueva;
  }

  return fila[b.length];
};

/* Sin nombre anterior (ej: importado vacío) se permite cualquiera */
export const cambioNombrePermitido = (antes, despues) =>
  palabrasNombre(antes).length === 0 || cambiosEnNombre(antes, despues) <= 1;

export const MENSAJE_NOMBRE = "El nombre no se puede cambiar, solo corregir la ortografía";
