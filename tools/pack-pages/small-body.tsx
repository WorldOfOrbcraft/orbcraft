import React from "react";
interface Parameter {
  name: string;
  value: string;
  units: string | null;
  sigma: string | null;
  ref: string | null;
  notes: string | null;
}
export interface SmallBody {
  name: string;
  designation: string;
  jpl: { fullname: string; spkid: string };
  naifId: number;
  raw: string;
  url: string;
  retrievedAt: string;
  parameters: Parameter[];
  notReported: string[];
  kind: string;
}
const columns = [
  "Field 字段",
  "Value 原值",
  "Unit 单位",
  "1σ",
  "Reference 依据",
  "Notes 备注",
];
export function Body({ body }: { body: SmallBody }) {
  return (
    <details>
      <summary>
        {body.name} · {body.designation} · SPK {body.jpl.spkid}
      </summary>
      <p>
        {body.jpl.fullname} · {body.retrievedAt} · Solar NAIF {body.naifId} ·{" "}
        <a href={body.raw}>Raw JSON 原始记录</a> ·{" "}
        <a href={body.url}>JPL API</a>
      </p>
      <div className="table">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th scope="col" key={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.parameters.map((p, i) => (
              <tr key={i}>
                {[p.name, p.value, p.units, p.sigma, p.ref, p.notes].map(
                  (v, j) => (
                    <td key={j}>{v ?? "—"}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Not reported by SBDB / SBDB 未提供：{body.notReported.join(", ")}</p>
    </details>
  );
}
