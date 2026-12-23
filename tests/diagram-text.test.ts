import { deflateSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { diagramTextLines } from "../host/workspace/diagram-text";

const model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="zone" parent="1" value="Server 1" vertex="1"/>
<mxCell id="a" parent="zone" value="&lt;b&gt;Ingestion&lt;/b&gt;&lt;br&gt;uploads &amp;amp; APIs" style="image=data:image/svg+xml,${"A".repeat(900)}" vertex="1"><mxGeometry x="1"/></mxCell>
<object id="b" label="RabbitMQ" owner="x"><mxCell parent="zone" vertex="1"/></object>
<mxCell id="e" parent="1" edge="1" source="a" target="b"/><mxCell id="l" parent="e" value="jobs"/></root></mxGraphModel>`;
const expected = [
  "=== Diagram page: Main ===",
  "Box: Server 1",
  "Box: Ingestion uploads & APIs [inside: Server 1]",
  "Box: RabbitMQ [inside: Server 1]",
  "Arrow: Ingestion uploads & APIs -> RabbitMQ (jobs)",
];

describe("draw.io diagrams", () => {
  it("lists boxes with their container and arrows with their label", () => {
    expect(diagramTextLines(strToU8(`<mxfile><diagram id="p" name="Main">${model}</diagram></mxfile>`))).toEqual(expected);
  });

  it("reads compressed pages", () => {
    const compressed = Buffer.from(deflateSync(strToU8(encodeURIComponent(model)))).toString("base64");
    expect(diagramTextLines(strToU8(`<mxfile><diagram name="Main">${compressed}</diagram></mxfile>`))).toEqual(expected);
  });

  it("returns null for anything else", () => {
    expect(diagramTextLines(strToU8("<html></html>"))).toBeNull();
    expect(diagramTextLines(strToU8("<diagram name=\"x\">%%%</diagram>"))).toBeNull();
  });
});
