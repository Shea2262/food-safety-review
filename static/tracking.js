/* Match a tracking point to playback without assuming one tracking FPS. */
const FoodTracking = {
  tolerance(points) {
    const steps=[];
    for(let i=1;i<Math.min(points.length,101);i++) {
      const step=points[i].time-points[i-1].time;
      if(Number.isFinite(step)&&step>0)steps.push(step);
    }
    steps.sort((a,b)=>a-b);
    return Math.max(.15,Math.min(1.2,(steps[Math.floor(steps.length/2)]||.1)*1.5));
  },
  point(person,time) {
    const points=person.tracking||[];
    let lo=0,hi=points.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(points[mid].time<=time)lo=mid+1;else hi=mid;}
    const point=points[lo-1];
    if(!point||time-point.time>=(person.trackingTolerance??this.tolerance(points)))return null;
    const box=point.bbox;
    return Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[2]>box[0]&&box[3]>box[1]?point:null;
  }
};
if(typeof module!=='undefined')module.exports=FoodTracking;
