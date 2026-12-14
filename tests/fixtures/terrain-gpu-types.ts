declare global {interface Window {terrainGpu: (cases: {lon: number; lat: number; hillshade: boolean; palette: string}[]) => {gpu: number[]; cpu: number[]}[]}}
export {}
