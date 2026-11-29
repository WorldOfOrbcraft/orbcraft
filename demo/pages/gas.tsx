import React from "react";

export function GasPage() {
  return (
    <>
      <main>
        <form>
          <h1>Gas planets</h1>
          <label>
            Preset <select id="preset"></select>
          </label>
          <label>
            Seed <input id="seed" type="number" step="1" required />
          </label>
          <label>
            Band count{" "}
            <input id="bands" type="range" min="2" max="32" step="1" />
          </label>
          <label>
            Storms <input id="storms" type="checkbox" />
          </label>
          <label>
            Storm density{" "}
            <input id="density" type="range" min="0" max="1" step="0.01" />
          </label>
          <label>
            Rings <input id="rings" type="checkbox" />
          </label>
          <label>
            Ring opacity{" "}
            <input id="opacity" type="range" min="0" max="2" step="0.01" />
          </label>
          <label>
            Quality{" "}
            <select id="quality" defaultValue="balanced">
              <option>performance</option>
              <option>balanced</option>
              <option>quality</option>
            </select>
          </label>
          <label>
            Animate <input id="animate" type="checkbox" defaultChecked />
          </label>
          <button type="button" id="bake">
            Bake static snapshot
          </button>
          <label htmlFor="settings">Settings JSON</label>
          <textarea id="settings" rows={5} spellCheck="false"></textarea>
          <button type="button" id="save">
            Save settings
          </button>
          <button type="button" id="load">
            Load settings
          </button>
          <p id="status" role="status"></p>
        </form>
        <div id="viewport">
          <canvas aria-label="Gas planet preview"></canvas>
        </div>
      </main>
    </>
  );
}
