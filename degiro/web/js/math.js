// Formulas as MathML, which browsers draw themselves; the font is Latin Modern
// Math, the one LaTeX uses.

const M = (() => {
  const make = (name) => (...children) =>
    create(document.createElementNS("http://www.w3.org/1998/Math/MathML", name), null, children.map((child) => (typeof child === "string" ? row(child) : child)));
  const leaf = (name) => (text) => {
    const node = make(name)();
    node.textContent = text;
    return node;
  };
  const letter = leaf("mi"), number = leaf("mn"), words = leaf("mtext");
  const sign = leaf("mo");
  // Brackets grow with what is inside, but only need to around a fraction.
  const group = (...parts) => {
    const content = row(...parts), brackets = [sign("("), sign(")")];
    if (!content.querySelector("mfrac")) for (const bracket of brackets) bracket.setAttribute("stretchy", "false");
    return row(brackets[0], content, brackets[1]);
  };

  // Reads simple notation: "R_p − R_f = 52". Single letters become italic
  // symbols, x_y a subscript, longer words stay upright text and ~ is a space.
  const PATTERN = /[A-Za-zα-ω]_(?:\{[^}]*\}|[A-Za-z0-9]+)|[A-Za-z][A-Za-z’]+(?: [A-Za-z’]{2,})*|[A-Za-zα-ω]|\d+(?:\.\d+)?|\S/g;
  const token = (text) => {
    if (text[1] === "_") return make("msub")(letter(text[0]), row(text.slice(2).replace(/[{}]/g, "")));
    if (/^\d/.test(text)) return number(text);
    if (/^[A-Za-zα-ω]/.test(text)) return text.length === 1 ? letter(text) : words(text);
    if (text === "~") return words("\u00a0"); // a space
    return sign(text);
  };
  const row = (...parts) => create(make("mrow")(), null, parts.flatMap((part) => (typeof part === "string" ? part.match(PATTERN).map(token) : part)));

  const under = (operator) => (below, above) => above ? make("munderover")(sign(operator), below, above) : make("munder")(sign(operator), below);
  return {
    row,
    frac: make("mfrac"), // (top, bottom)
    sup: make("msup"), // (base, exponent)
    root: make("msqrt"),
    under: (text, below) => make("munder")(words(text), below),
    sum: under("∑"),
    product: under("∏"),
    // An average: the symbol with a line above it.
    mean: (symbol) => {
      const line = sign("¯");
      line.setAttribute("stretchy", "false");
      const accented = make("mover")(symbol, line);
      accented.setAttribute("accent", "true");
      return accented;
    },
    group,
    // Whole formula: inline, or on its own line.
    formula: (content, isBlock = true) => {
      const node = make("math")(content);
      if (isBlock) node.setAttribute("display", "block");
      return node;
    },
  };
})();
