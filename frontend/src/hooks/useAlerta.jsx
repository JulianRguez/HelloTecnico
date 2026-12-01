// src/hooks/useAlerta.jsx
// Permite usar el componente Alerta como window.confirm / window.alert,
// pero con await:
//
//   const { alerta, confirmar, avisar } = useAlerta();
//   if (!(await confirmar({ titulo, texto }))) return;
//   await avisar({ titulo, texto });
//
// y en el JSX del componente: {alerta}
import { useCallback, useRef, useState } from "react";
import Alerta from "../componentes/Alerta";

export default function useAlerta() {
  const [opciones, setOpciones] = useState(null);
  const resolverRef = useRef(null);

  const abrir = useCallback(
    (config) =>
      new Promise((resolve) => {
        resolverRef.current = resolve;
        setOpciones(config);
      }),
    [],
  );

  const cerrar = (respuesta) => {
    setOpciones(null);
    resolverRef.current?.(respuesta);
    resolverRef.current = null;
  };

  // Pregunta con Aceptar / Cancelar. Devuelve true o false.
  const confirmar = useCallback(
    (config) => abrir({ ...config, conCancelar: true }),
    [abrir],
  );

  // Mensaje informativo, solo con Aceptar.
  const avisar = useCallback(
    (config) => abrir({ ...config, conCancelar: false }),
    [abrir],
  );

  const alerta = (
    <Alerta
      visible={!!opciones}
      titulo={opciones?.titulo}
      texto={opciones?.texto}
      textoAceptar={opciones?.textoAceptar}
      textoCancelar={opciones?.textoCancelar}
      onClose={() => cerrar(true)}
      onCancel={opciones?.conCancelar ? () => cerrar(false) : undefined}
    />
  );

  return { alerta, confirmar, avisar };
}
