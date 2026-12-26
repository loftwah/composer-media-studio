// Two original procedural props. Dimensions, camera and timing are part of scene version 1.
export const example = {
  subject: "camera",
  palette: "lagoon",
  direction: "up",
  density: 64,
  duration: 5,
  seed: 7,
  rain: 75,
  speed: 100,
  portrait: false,
};
export type Look = typeof example;

const quad = `#version 300 es
out vec2 uv;
void main(){uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);gl_Position=vec4(uv*2.-1.,0,1);}`;
const common = `#version 300 es
precision highp float;
uniform float aspect,phase,clock,amount,seed,alt;
in vec2 uv;
out vec4 color;
`;
const sky =
  common +
  `
void main(){
 vec2 p=(uv-.5)*vec2(aspect,1.);
 vec3 a=mix(vec3(.015,.27,.35),vec3(.31,.09,.45),alt);
 vec3 b=mix(vec3(1.,.39,.15),vec3(.7,.99,.14),alt);
 vec3 c=vec3(.01,.018,.055)+a*exp(-length(p-vec2(.1,.1))*2.)*.8;
 float ring=abs(length(p-vec2(.0,.025))-.37*min(1.,aspect));
 c+=b*(.09*exp(-18.*ring)+.18*exp(-90.*ring)+.78*(1.-smoothstep(.001,.0035,ring)));
 for(int j=0;j<9;++j){
  float i=float(j);
  float x=(i-4.)*.188+sin(clock*.35+i)*.027;
  float y=-.26+sin(i*14.+.8)*.055;
  float d=length(vec2(p.x-x,p.y-y));
  c+=mix(a,b,.6+.4*sin(i*3.))*(.3*exp(-21.*d)+.22*(1.-smoothstep(.015,.022,d)));
 }
 float z=max(.001,-.24-p.y);
 vec2 floorUV=vec2(p.x,1.)/z;
 float grid=min(abs(fract(floorUV.x*.4)-.5),abs(fract(floorUV.y*.4)-.5));
 c+=a*2.*smoothstep(.01,.23,z)*(1.-smoothstep(.0,.02,grid));
 c*=1.-.42*dot(p,p);
 color=vec4(c,1.);
}`;

const wet =
  common +
  `
float random(vec2 x){return fract(sin(dot(x,vec2(94.63,53.1))+seed)*4731.1);}
vec3 bead(vec2 p,float fall){
 float speed=.24+random(vec2(floor(p.x),1.))*.9;
 p.y+=fall*clock*speed;
 vec2 id=floor(p),u=fract(p)-.5;
 float pick=random(id);
 if(pick>amount*.78)return vec3(0.);
 u-=vec2(random(id+53.),random(id-72.))*.44-.22;
 u.x+=.022*fall*sin(32.*u.y+pick*54.);
 u.y*=1.-.21*fall;
 float radius=.08+.115*random(id+32.);
 vec2 q=u/radius;
 float r=length(q);
 float mask=1.-smoothstep(.77,1.,r);
 return vec3(q*mask,mask*sqrt(max(0.,1.-r*r)));
}
void main(){
 vec2 p=uv*vec2(aspect,1.);
 vec3 big=bead(p*7.9,1.);
 vec3 small=bead(p*20.+5.,0.);
 vec3 drop=big.z>.01?big:small*.72;
 color=vec4(.5+.5*drop.xy,drop.z,1.);
}`;
const lens =
  common +
  `
uniform sampler2D scene,field;
void main(){
 vec3 base=texture(scene,uv).rgb;
 if(amount<=0.){color=vec4(base,1.);return;}
 vec3 drop=texture(field,uv).rgb;
 vec2 slope=(drop.xy-.5)*2.;
 vec2 pos=uv+slope*vec2(1./aspect,1.)*.053;
 vec3 bent=texture(scene,pos).rgb;
 float gleam=pow(max(0.,dot(slope,vec2(-.85,.7))),5.);
 vec3 c=mix(base,bent*.93+gleam*.95,amount*smoothstep(0.,.1,drop.z));
 color=vec4(c,1.);
}`;
const vert = `#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 paint;
uniform float aspect,phase,orientation,detail,front;
out vec3 n,mat;
out float gap;
void main(){
 float theta=.49*cos(phase*2.9+.4);
 mat3 yaw=mat3(cos(theta),0.,-sin(theta),0.,1.,0.,sin(theta),0.,cos(theta));
 mat3 tilt=mat3(1.,0.,0.,0.,.961,.276,0.,-.276,.961);
 vec3 p=tilt*yaw*point;
 n=tilt*yaw*normal;
 mat=paint;
 gap=front-orientation*(point.y+.1*point.x);
 float distance=5.-p.z;
 gl_Position=vec4((p.xy+vec2(0.,.035))*3.15*min(aspect,1.27)/vec2(aspect,1.),1.-p.z*.9-detail*.007,distance);
 gl_PointSize=3.7;
}`;
const frag = `#version 300 es
precision highp float;
in vec3 n,mat;
in float gap;
uniform float detail,alt;
out vec4 color;
void main(){
 vec3 hot=mix(vec3(.15,.99,1.),vec3(1.,.79,.19),alt);
 if(detail>.5){
   if(gap>.02||gap<-.48)discard;
   if(detail>1.5&&length(gl_PointCoord-.5)>.47)discard;
   color=vec4(mix(hot,vec3(1.),detail>1.5?.76:.02)*(1.-smoothstep(.2,.49,-gap)),1.);
 }else{
   vec3 N=normalize(n);
   vec3 L=normalize(vec3(-.45,.75,.68));
   float lit=max(dot(N,L),0.);
   float gloss=pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),50.);
   vec3 c=mat*(.46+.66*lit)+vec3(.93,1.,1.)*.33*gloss;
   c+=vec3(.15,.52,.88)*.36*pow(1.-abs(N.z),3.)+vec3(.36,.105,.04)*max(0.,N.x);
   c+=hot*.58*exp(-abs(gap)*38.);
   float rim=(1.-smoothstep(.35,.93,abs(N.z)))*(.33+.29*lit);
   vec3 under=vec3(.035,.062,.105)+hot*(.08*lit+rim)+mat*.13;
   color=vec4(gap>0.?c:under,1.);
 }
}`;

function shape(o: Look) {
  const vertices: number[] = [],
    lines: number[] = [],
    faces: number[] = [];
  const dark = [0.064, 0.095, 0.146],
    steel = [0.38, 0.51, 0.59],
    white = [0.9, 0.91, 0.845],
    gold = [1, 0.61, 0.085];
  const body =
    o.palette === "lagoon" ? [0.052, 0.68, 0.69] : [0.99, 0.28, 0.12];
  // Rounded rectangular or circular sections, facing the lens. Build cage edges from the same indexed surface.
  function housing(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: number[],
    power = 5,
  ) {
    const base = vertices.length / 9,
      m = o.density;
    const sign = (t: number) => Math.sign(t) * Math.abs(t) ** (2 / power);
    for (const [scale, dz, slope] of [
      [0.001, -1, -1],
      [0.9, -1, -1],
      [1, -0.75, 0],
      [1, 0.75, 0],
      [0.9, 1, 1],
      [0.001, 1, 1],
    ]) {
      for (let i = 0; i < m; i++) {
        const a = (i * 2 * Math.PI) / m,
          X = sign(Math.cos(a)),
          Y = sign(Math.sin(a));
        const nx = Math.sign(X) * Math.abs(X) ** (power - 1),
          ny = Math.sign(Y) * Math.abs(Y) ** (power - 1);
        const k = vertices.length / 9;
        vertices.push(
          x + X * w * scale,
          y + Y * h * scale,
          z + d * dz,
          nx * (1 - 0.78 * Math.abs(slope)),
          ny * (1 - 0.78 * Math.abs(slope)),
          slope,
          ...c,
        );
        if (k >= base + m) {
          const b = k + (i + 1 === m ? 1 - m : 1);
          faces.push(k - m, b - m, k, b - m, b, k);
          lines.push(k, b, k, k - m);
        }
      }
    }
  }
  function dial(
    x: number,
    y: number,
    z: number,
    r: number,
    d: number,
    c: number[],
  ) {
    housing(x, y, z, r, r, d, c, 2);
  }
  housing(0, 0, 0, 1, 0.64, 0.26, body, 7);
  housing(0, 0, 0.24, 0.98, 0.61, 0.065, dark, 7);
  housing(0, 0, 0.3, 0.946, 0.57, 0.038, body, 7);
  if (o.subject === "camera") {
    housing(-0.15, 0.62, 0, 0.35, 0.115, 0.19, steel);
    housing(0.62, 0.64, 0, 0.16, 0.078, 0.13, gold);
    housing(0.63, 0.35, 0.36, 0.185, 0.105, 0.032, dark);
    housing(0.63, 0.35, 0.394, 0.146, 0.065, 0.016, white);
    for (let j = 0; j < 5; j++)
      housing(-0.8 + 0.042 * j, -0.1, 0.348, 0.013, 0.29, 0.011, dark);
    dial(-0.04, 0, 0.39, 0.53, 0.085, dark);
    dial(-0.04, 0, 0.49, 0.47, 0.065, steel);
    dial(-0.04, 0, 0.55, 0.43, 0.088, dark);
    dial(-0.04, 0, 0.64, 0.365, 0.024, gold);
    dial(-0.04, 0, 0.673, 0.345, 0.032, dark);
    dial(-0.04, 0, 0.71, 0.255, 0.027, [0.035, 0.17, 0.28]);
    dial(-0.04, 0, 0.74, 0.17, 0.017, [0.016, 0.038, 0.1]);
    dial(-0.14, 0.115, 0.76, 0.054, 0.01, white);
    dial(0.68, -0.26, 0.346, 0.065, 0.019, gold);
  } else {
    dial(-0.39, -0.03, 0.36, 0.45, 0.058, dark);
    dial(-0.39, -0.03, 0.43, 0.393, 0.032, steel);
    dial(-0.39, -0.03, 0.47, 0.342, 0.035, dark);
    dial(-0.39, -0.03, 0.5, 0.16, 0.03, gold);
    housing(0.42, 0.27, 0.36, 0.362, 0.136, 0.03, dark);
    for (let j = 0; j < 11; j++)
      housing(
        0.14 + 0.056 * j,
        0.27,
        0.402,
        0.01,
        j % 5 ? 0.039 : 0.074,
        0.01,
        j === 5 ? gold : white,
      );
    for (let j = 0; j < 2; j++) {
      dial(0.238 + j * 0.37, -0.18, 0.38, 0.16, 0.07, dark);
      dial(0.238 + j * 0.37, -0.18, 0.45, 0.122, 0.02, white);
      housing(0.238 + j * 0.37, -0.105, 0.48, 0.012, 0.045, 0.01, dark);
    }
  }
  return {
    vertices: new Float32Array(vertices),
    faces: new Uint16Array(faces),
    lines: new Uint16Array(lines),
  };
}

export function createStage(canvas: HTMLCanvasElement, look: Look) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl || gl.isContextLost())
    throw Error(
      "This preview needs WebGL 2. Try a browser with hardware acceleration.",
    );
  const cleanup: (() => void)[] = [];
  const dispose = () => {
    for (const fn of cleanup.splice(0)) fn();
  };
  try {
    const program = (vertex: string, fragment: string) => {
      const p = gl.createProgram()!;
      cleanup.push(() => gl.deleteProgram(p));
      for (const [type, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(p, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS))
        throw Error("This device cannot draw the scan. Try another browser.");
      const location = new Map<string, WebGLUniformLocation | null>();
      function uniform(name: string) {
        if (!location.has(name))
          location.set(name, gl!.getUniformLocation(p, name));
        return location.get(name)!;
      }
      return (values: Record<string, number>) => {
        gl.useProgram(p);
        for (const [key, val] of Object.entries(values))
          gl.uniform1f(uniform(key), val);
        return uniform;
      };
    };
    const object = program(vert, frag),
      background = program(quad, sky),
      drops = program(quad, wet),
      composite = program(quad, lens);
    const w = canvas.width,
      h = canvas.height;
    const target = (width: number, height: number, depth: boolean) => {
      const frame = gl.createFramebuffer(),
        texture = gl.createTexture();
      cleanup.push(() => {
        gl.deleteFramebuffer(frame);
        gl.deleteTexture(texture);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      for (const edge of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, edge, gl.CLAMP_TO_EDGE);
      for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0,
      );
      if (depth) {
        const z = gl.createRenderbuffer();
        cleanup.push(() => gl.deleteRenderbuffer(z));
        gl.bindRenderbuffer(gl.RENDERBUFFER, z);
        gl.renderbufferStorage(
          gl.RENDERBUFFER,
          gl.DEPTH_COMPONENT24,
          width,
          height,
        );
        gl.framebufferRenderbuffer(
          gl.FRAMEBUFFER,
          gl.DEPTH_ATTACHMENT,
          gl.RENDERBUFFER,
          z,
        );
      }
      if (
        !texture ||
        !frame ||
        gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
      )
        throw Error("Not enough graphics memory for the scan.");
      return {
        texture,
        bind() {
          gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
          gl.viewport(0, 0, width, height);
        },
      };
    };
    const scene = target(w, h, true),
      field = target(w / 2, h / 2, false);
    const mesh = shape(look);
    const vao = gl.createVertexArray();
    cleanup.push(() => gl.deleteVertexArray(vao));
    gl.bindVertexArray(vao);
    function buffer(
      type: number,
      data: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
    ) {
      const id = gl!.createBuffer();
      cleanup.push(() => gl!.deleteBuffer(id));
      gl!.bindBuffer(type, id);
      gl!.bufferData(type, data, gl!.STATIC_DRAW);
      return id;
    }
    buffer(gl.ARRAY_BUFFER, mesh.vertices);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
    }
    const triangles = buffer(gl.ELEMENT_ARRAY_BUFFER, mesh.faces),
      cage = buffer(gl.ELEMENT_ARRAY_BUFFER, mesh.lines);
    gl.bindVertexArray(null);
    function draw(time: number, dry = false) {
      if (gl!.isContextLost())
        throw Error("The graphics context closed. Reopen the preview.");
      const g = gl!;
      const phase = Math.min(1, Math.max(0, time / look.duration));
      const amount = dry
        ? 0
        : look.rain * 0.01 * Math.min(1, phase * 5, (1 - phase) * 5);
      const common = {
        aspect: w / h,
        phase,
        clock: (time * look.speed) / 100,
        amount,
        seed: look.seed,
        alt: Number(look.palette === "ember"),
      };
      const front = -1.5 + 2.78 * phase;
      scene.bind();
      g.disable(g.DEPTH_TEST);
      g.clear(g.DEPTH_BUFFER_BIT);
      background(common);
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindVertexArray(vao);
      g.enable(g.DEPTH_TEST);
      const params = {
        ...common,
        front,
        orientation: look.direction === "up" ? 1 : -1,
      };
      object({ ...params, detail: 0 });
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, triangles);
      g.drawElements(g.TRIANGLES, mesh.faces.length, g.UNSIGNED_SHORT, 0);
      g.depthMask(false);
      object({ ...params, detail: 1 });
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, cage);
      g.drawElements(g.LINES, mesh.lines.length, g.UNSIGNED_SHORT, 0);
      object({ ...params, detail: 2 });
      g.drawArrays(g.POINTS, 0, mesh.vertices.length / 9);
      g.depthMask(true);
      g.disable(g.DEPTH_TEST);
      g.bindVertexArray(null);
      if (amount > 0) {
        field.bind();
        drops(common);
        g.drawArrays(g.TRIANGLES, 0, 3);
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.viewport(0, 0, w, h);
      const u = composite(common);
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, scene.texture);
      g.uniform1i(u("scene"), 0);
      g.activeTexture(g.TEXTURE1);
      g.bindTexture(g.TEXTURE_2D, field.texture);
      g.uniform1i(u("field"), 1);
      g.drawArrays(g.TRIANGLES, 0, 3);
    }
    return {
      draw,
      dispose,
      vertices: mesh.vertices.length / 9,
      triangles: mesh.faces.length / 3,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
