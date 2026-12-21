import type {NrMode} from './merger'

// Ruiz et al., https://arxiv.org/pdf/0707.4654, eqs. 3.14–3.19.
// Store only nonzero neighbours. P+ = Px + i Py uses twice the Pz prefactor.
export function momentumCouplings(modes: readonly NrMode[]) {
  const id = (l:number, m:number) => l*l+l+m
  const index = new Map(modes.map(({ell,m},i)=>[id(ell,m),i]))
  const xy:number[] = [], z:number[] = []
  const b = (l:number,m:number) =>
    Math.sqrt((l-2)*(l+2)*(l+m)*(l+m-1)/((2*l-1)*(2*l+1)))/l
  const d = (l:number,m:number) =>
    Math.sqrt((l-2)*(l+2)*(l-m)*(l+m)/((2*l-1)*(2*l+1)))/l
  modes.forEach(({ell:l,m},i)=>{
    function add(list:number[], ell:number, order:number, coefficient:number) {
      if (ell < 2 || Math.abs(order)>ell) return
      const j=index.get(id(ell,order))
      if(j!==undefined && coefficient!==0) list.push(i,j,coefficient)
    }
    add(xy,l,m+1,2*Math.sqrt((l-m)*(l+m+1))/(l*(l+1)))
    add(xy,l-1,m+1,b(l,-m))
    add(xy,l+1,m+1,-b(l+1,m+1))
    add(z,l,m,2*m/(l*(l+1)))
    // Conjugate pair gives the same real part in either direction.
    add(z,l+1,m,2*d(l+1,m))
  })
  return (re:Float64Array, im:Float64Array) => {
    let x=0,y=0,vertical=0
    for(let k=0;k<xy.length;k+=3) {
      const i=xy[k]!, j=xy[k+1]!, w=xy[k+2]!
      x+=w*(re[i]!*re[j]!+im[i]!*im[j]!)
      y+=w*(im[i]!*re[j]!-re[i]!*im[j]!)
    }
    for(let k=0;k<z.length;k+=3) {
      const i=z[k]!, j=z[k+1]!
      vertical+=z[k+2]!*(re[i]!*re[j]!+im[i]!*im[j]!)
    }
    return {x,y,z:vertical}
  }
}
