// The Draft Assistant logo (same shapes as icons/logo.svg), built without
// innerHTML so the page's Trusted Types policy cannot block it.

const svgNamespace = "http://www.w3.org/2000/svg";

function svgElement(tag: string, attributes: Readonly<Record<string, string>>, ...children: Element[]): Element {
  const created = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) {
    created.setAttribute(name, value);
  }
  created.append(...children);
  return created;
}

export function createLogo(): Element {
  const gradient = svgElement(
    "linearGradient", { id: "tda-gradient", x1: "0", y1: "0", x2: "1", y2: "1" },
    svgElement("stop", { offset: "0", "stop-color": "#7c6cf6" }),
    svgElement("stop", { offset: "1", "stop-color": "#3f37c9" }),
  );
  return svgElement(
    "svg", { viewBox: "0 0 48 48", class: "logo", "aria-hidden": "true" },
    svgElement("defs", {}, gradient),
    svgElement("rect", { width: "48", height: "48", rx: "12", fill: "url(#tda-gradient)" }),
    svgElement("path", { d: "M14 10h20a6 6 0 0 1 6 6v11a6 6 0 0 1-6 6H23l-8 7v-7h-1a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6z", fill: "#fff" }),
    svgElement("path", { d: "M24 13c1 5.2 3.3 7.5 8.5 8.500C27.300 22.500 25 24.800 24 30c-1-5.200-3.300-7.500-8.500-8.500C20.700 20.500 23 18.200 24 13z", fill: "#4f46e5" }),
  );
}
