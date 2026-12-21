import {execFile} from 'node:child_process'
import {AgentFault} from './contracts'

// The PDF is generated in memory by Orbcraft. The converter never receives a caller-supplied path.
export function rasterMap(pdf:Uint8Array,width:number,height:number):Promise<Buffer> {
  return new Promise((resolve,reject)=>{
    const child=execFile('pdftoppm',['-r','72','-singlefile','-png','-'],
      {encoding:'buffer',windowsHide:true,timeout:60000,maxBuffer:width*height*4+1048576},(error,bytes)=>{
        if (error?.code==='ENOENT') return reject(new AgentFault('encoder_unavailable','Map PNG requires Poppler pdftoppm on PATH. SVG and PDF are built in.'))
        if (error || bytes.length<24 || bytes.readUInt32BE(0)!==0x89504e47 ||
            bytes.readUInt32BE(16)!==width || bytes.readUInt32BE(20)!==height)
          return reject(new AgentFault('export_failed','Map rasterization failed or returned unexpected dimensions.'))
        resolve(bytes)
      })
    // A converter exiting early also reports its failure through the completion callback.
    child.stdin?.on('error',()=>{}).end(pdf)
  })
}
