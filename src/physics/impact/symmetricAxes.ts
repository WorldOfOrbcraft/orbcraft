import {dot3} from '../../core/sphereMath'
import type {ImpactVector as V} from './offline'

export function principalAxes(m:readonly number[]):{values:V,axes:[V,V,V]}{
  const a=[[m[0],m[1],m[2]],[m[3],m[4],m[5]],[m[6],m[7],m[8]]]
  return symmetricAxes(a,m.reduce((s,x)=>s+x*x,0),principalSign)
}

function principalSign(e:V):V{
  const big=e.reduce((best,x,k)=>Math.abs(x)>Math.abs(e[best])+1e-12?k:best,0)
  return e[big]<0?[-e[0],-e[1],-e[2]]:e
}

// Rotate a private copy of a symmetric tensor. Crack normals and principal
// axes have different sign conventions, even at exactly zero components.
export function symmetricAxes(a:number[][],normSquared:number,orient:(axis:V)=>V){
  const tiny=1e-30*normSquared,v=[[1,0,0],[0,1,0],[0,0,1]]
  for(let sweep=0;sweep<60;sweep++){
    if(a[0][1]**2+a[0][2]**2+a[1][2]**2<=tiny)break
    for(let pair=0;pair<3;pair++){
      const p=pair===2?1:0,q=pair===0?1:2
      if(!a[p][q])continue
      const theta=(a[q][q]-a[p][p])/(2*a[p][q])
      const t=(theta<0?-1:1)/(Math.abs(theta)+Math.sqrt(theta*theta+1))
      const c=1/Math.sqrt(t*t+1),s=t*c,app=a[p][p],aqq=a[q][q],apq=a[p][q]
      a[p][p]=app-t*apq;a[q][q]=aqq+t*apq;a[p][q]=a[q][p]=0
      const r=3-p-q,arp=a[r][p],arq=a[r][q]
      a[r][p]=a[p][r]=c*arp-s*arq
      a[r][q]=a[q][r]=s*arp+c*arq
      for(let k=0;k<3;k++){
        const vp=v[k][p],vq=v[k][q]
        v[k][p]=c*vp-s*vq;v[k][q]=s*vp+c*vq
      }
    }
  }
  const order=[0,1,2].sort((i,j)=>a[i][i]-a[j][j])
  const axes=order.map(i=>orient([v[0][i],v[1][i],v[2][i]])) as [V,V,V]
  return {values:order.map(i=>a[i][i]) as V,axes}
}
/** Pseudo-inverse product I⁺ L: axes with no inertia carry no spin. */
export function applyInverse(values:V,axes:[V,V,V],L:V):V{
  const w:V=[0,0,0]
  for(let k=0;k<3;k++)if(values[k]>1e-12*values[2]){
    const c=dot3(axes[k],L)/values[k]
    for(let i=0;i<3;i++)w[i]+=c*axes[k][i]
  }
  return w
}
