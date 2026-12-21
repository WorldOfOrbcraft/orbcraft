export type ExecutionProfile='offline'|'realtime'
export function executionProfile(mode:ExecutionProfile){
  if(mode!=='offline'&&mode!=='realtime')throw RangeError('Expected offline or realtime')
  const offline=mode==='offline'
  return {mode,
    system:offline ? {width:1920,height:1080,segments:192} : {width:960,height:540,segments:48},
    planet:{segments:offline?768:64,width:offline?2048:512,height:offline?2048:512},
    svg:offline?{precision:3,tolerancePx:0,minAreaPx:0}:{precision:1,tolerancePx:.25,minAreaPx:.5},
    map:{maxStepDeg:offline ? .05 : 1,decimals:offline?8:3},
    gravity:{theta:offline ? 0 : .5,order:2 as const,method:'probe' as const},
    cuda:{exact:offline},
    climate:offline?{width:144,height:72,giantWidth:96,giantHeight:48,levels:32,frame:1024}:
      {width:72,height:36,giantWidth:48,giantHeight:24,levels:16,frame:560}
  }
}
