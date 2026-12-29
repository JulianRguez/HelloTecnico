import { useEffect, useRef, useState } from "react";
import { pesos } from "../utils/clientesApi";

/*
  Herramientas al lado de la Caja Diaria:
  - Calculadora básica: con el mouse o con el teclado (números, + - * /,
    Enter o =, Retroceso para borrar y Esc para limpiar).
  - Billetes: se escribe cuánto hay en monedas y cuántos billetes hay
    de cada valor, y da el total en caja.
  No se guarda nada: es solo para contar.
*/

const BILLETES = [100000, 50000, 20000, 10000, 5000, 2000];

const numero = (v) => Math.max(0, Math.round(Number(v) || 0));

/* ------------------------- Calculadora ------------------------- */

const OPERAR = {
  "+": (a, b) => a + b,
  "−": (a, b) => a - b,
  "×": (a, b) => a * b,
  "÷": (a, b) => (b === 0 ? NaN : a / b),
};

const mostrar = (n) =>
  Number.isFinite(n) ? n.toLocaleString("es-CO", { maximumFractionDigits: 6 }) : "Error";

function Calculadora() {
  const [entrada, setEntrada] = useState("0"); // lo que se está escribiendo
  const [acumulado, setAcumulado] = useState(null);
  const [operador, setOperador] = useState(null);
  const [nueva, setNueva] = useState(true); // el próximo dígito empieza un número

  const digito = (d) => {
    if (nueva) {
      setEntrada(d === "," ? "0," : d);
      setNueva(false);
      return;
    }
    if (d === "," && entrada.includes(",")) return;
    if (entrada.replace(/\D/g, "").length >= 15) return;
    setEntrada(entrada === "0" && d !== "," ? d : entrada + d);
  };

  const valorEntrada = () => Number(entrada.replace(",", "."));

  const calcular = () => {
    if (operador === null || acumulado === null) return valorEntrada();
    return OPERAR[operador](acumulado, valorEntrada());
  };

  const elegirOperador = (op) => {
    const resultado = nueva && operador ? acumulado : calcular();
    setAcumulado(resultado);
    setOperador(op);
    setEntrada(String(resultado).replace(".", ","));
    setNueva(true);
  };

  const igual = () => {
    const resultado = calcular();
    setEntrada(Number.isFinite(resultado) ? String(resultado).replace(".", ",") : "Error");
    setAcumulado(null);
    setOperador(null);
    setNueva(true);
  };

  const limpiar = () => {
    setEntrada("0");
    setAcumulado(null);
    setOperador(null);
    setNueva(true);
  };

  const borrar = () => {
    if (nueva) return;
    setEntrada(entrada.length > 1 ? entrada.slice(0, -1) : "0");
  };

  const pantalla = entrada === "Error" ? "Error" : mostrar(Number(entrada.replace(",", ".")));

  /*
    Teclado: funciona mientras se ve la calculadora y el cursor no
    está escribiendo en una casilla (ej: el concepto de un gasto).
  */
  const tecla = useRef(null);
  tecla.current = (e) => {
    const k = e.key;
    if (/^[0-9]$/.test(k)) return digito(k);
    if (k === "," || k === "." || k === "Decimal") return digito(",");
    if (k === "+") return elegirOperador("+");
    if (k === "-") return elegirOperador("−");
    if (k === "*" || k === "x" || k === "X") return elegirOperador("×");
    if (k === "/") return elegirOperador("÷");
    if (k === "Enter" || k === "=") return igual();
    if (k === "Backspace") return borrar();
    if (k === "Escape" || k === "Delete") return limpiar();
    return "ignorar";
  };

  useEffect(() => {
    const alTeclear = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const destino = e.target;
      if (destino.closest?.("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector(".cl-modal, .alerta-overlay")) return; // hay una ventana abierta

      if (tecla.current(e) !== "ignorar") e.preventDefault();
    };

    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, []);

  const teclas = [
    ["C", limpiar, "calc-limpiar"], ["←", borrar], ["÷", () => elegirOperador("÷"), "calc-op"], ["×", () => elegirOperador("×"), "calc-op"],
    ["7"], ["8"], ["9"], ["−", () => elegirOperador("−"), "calc-op"],
    ["4"], ["5"], ["6"], ["+", () => elegirOperador("+"), "calc-op"],
    ["1"], ["2"], ["3"], ["=", igual, "calc-igual"],
    ["0", null, "calc-cero"], [","],
  ];

  return (
    <div className="calculadora">
      <div className="calc-pantalla">
        <small>{acumulado !== null && operador ? `${mostrar(acumulado)} ${operador}` : " "}</small>
        <strong>{pantalla}{entrada.endsWith(",") ? "," : ""}</strong>
      </div>
      <div className="calc-teclas">
        {teclas.map(([texto, accion, clase]) => (
          <button key={texto} type="button" className={clase || ""} onClick={accion || (() => digito(texto))}>
            {texto}
          </button>
        ))}
      </div>
    </div>
  );
}

/* --------------------------- Billetes --------------------------- */

function Billetes() {
  const [monedas, setMonedas] = useState("");
  const [cantidades, setCantidades] = useState({}); // { 100000: "1", ... }

  const total = numero(monedas) + BILLETES.reduce((suma, b) => suma + b * numero(cantidades[b]), 0);

  return (
    <div className="billetes">
      <div className="billetes-fila">
        <span>Monedas</span>
        <input
          type="number"
          min="0"
          step="50"
          inputMode="numeric"
          placeholder="$ 0"
          value={monedas}
          onChange={(e) => setMonedas(e.target.value)}
        />
        <b>{pesos(numero(monedas))}</b>
      </div>

      {BILLETES.map((b) => (
        <div key={b} className="billetes-fila">
          <span>{b.toLocaleString("es-CO")}</span>
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            placeholder="0"
            value={cantidades[b] ?? ""}
            onChange={(e) => setCantidades({ ...cantidades, [b]: e.target.value })}
          />
          <b>{pesos(b * numero(cantidades[b]))}</b>
        </div>
      ))}

      <div className="billetes-total">
        <span>Total</span>
        <strong>{pesos(total)}</strong>
      </div>

      <button
        type="button"
        className="boton-secundario billetes-limpiar"
        onClick={() => {
          setMonedas("");
          setCantidades({});
        }}
      >
        Limpiar
      </button>
    </div>
  );
}

/* ------------------------- Contenedor ------------------------- */

function HerramientasCaja() {
  const [pestana, setPestana] = useState("Calculadora");

  return (
    <aside className="pagina-panel herramientas-caja">
      <nav className="rep-pestanas">
        {["Calculadora", "Billetes"].map((p) => (
          <button key={p} type="button" className={pestana === p ? "activa" : ""} onClick={() => setPestana(p)}>
            {p}
          </button>
        ))}
      </nav>
      {pestana === "Calculadora" ? <Calculadora /> : <Billetes />}
    </aside>
  );
}

export default HerramientasCaja;
