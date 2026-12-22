// Extracted from homo/shared/coastBinary.ts; provenance in docs/extraction.json.
import type{MultiLineString}from'../core/geojson'
const SCALE=10_000_000,MAGIC=0x314f4348
/** Lossless for source coordinates rounded to seven decimal places. */
export function encodeCoast(shape:MultiLineString):Uint8Array{
 const count=shape.coordinates.reduce((sum,line)=>sum+line.length,0),bytes=new Uint8Array(8+shape.coordinates.length*4+count*8),view=new DataView(bytes.buffer)
 view.setUint32(0,MAGIC,true);view.setUint32(4,shape.coordinates.length,true);let offset=8
 for(const line of shape.coordinates){view.setUint32(offset,line.length,true);offset+=4;let x=0,y=0;for(const point of line){const nextX=Math.round(point[0]*SCALE),nextY=Math.round(point[1]*SCALE),dx=nextX-x,dy=nextY-y;if(Math.abs(dx)>2147483647||Math.abs(dy)>2147483647)throw new Error('Unsplit coastline seam');view.setInt32(offset,dx,true);view.setInt32(offset+4,dy,true);offset+=8;x=nextX;y=nextY}}
 return bytes
}
export function decodeCoast(bytes:Uint8Array):MultiLineString{
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);if(bytes.length<8||view.getUint32(0,true)!==MAGIC)throw new Error('Invalid coastline header')
 const count=view.getUint32(4,true);let offset=8;const coordinates:number[][][]=[]
 if(count>(bytes.length-8)/4)throw new Error('Invalid coastline line count')
 for(let i=0;i<count;i++){if(offset+4>bytes.length)throw new Error('Truncated coastline');const length=view.getUint32(offset,true);offset+=4;if(length>(bytes.length-offset)/8)throw new Error('Truncated coastline');const line:number[][]=[];let x=0,y=0;for(let j=0;j<length;j++){x+=view.getInt32(offset,true);y+=view.getInt32(offset+4,true);offset+=8;if(Math.abs(x)>180*SCALE||Math.abs(y)>90*SCALE)throw new Error('Invalid WGS84 coastline');line.push([x/SCALE,y/SCALE])}coordinates.push(line)}
 if(offset!==bytes.length)throw new Error('Unexpected coastline bytes')
 return{type:'MultiLineString',coordinates}
}
