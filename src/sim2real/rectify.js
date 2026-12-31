import { scaledIntrinsics } from './intrinsics.js';

// One shared GPU pass for all preview streams. Coordinates below are pixel centers,
// with y downward, matching OpenCV initUndistortRectifyMap and the Python adapter.
function createPass() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl) throw Error('WebGL2 unavailable for REAL camera rectification');
  const program = gl.createProgram();
  function shader(type, source) {
    const stage = gl.createShader(type);
    gl.shaderSource(stage, '#version 300 es\n' + source);
    gl.compileShader(stage);
    if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(stage));
    gl.attachShader(program, stage);
    gl.deleteShader(stage);
  }
  shader(
    gl.VERTEX_SHADER,
    `
    void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
      gl_Position = vec4(p, 0., 1.);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision highp float;
    uniform sampler2D image;
    uniform vec2 center, focal;
    uniform vec4 a, b;
    out vec4 color;
    void main() {
      vec2 size = vec2(textureSize(image, 0));
      vec2 p = vec2(gl_FragCoord.x, size.y-gl_FragCoord.y)-0.5-center;
      vec2 q = p / ((focal.x+focal.y)*0.5);
      float r = dot(q,q);
      vec3 powers = vec3(r,r*r,r*r*r);
      float radial = (1.+dot(powers,vec3(a.xy,b.x)))/(1.+dot(powers,b.yzw));
      vec2 tangential = r*a.wz + 2.*dot(q,a.wz)*q;
      vec2 uv = (center + focal*(q*radial + tangential) + 0.5)/size;
      vec2 weight = clamp(min(uv,1.-uv)*size + 0.5, 0., 1.);
      color = vec4(texture(image,uv).rgb*weight.x*weight.y,1.);
    }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const [focal, center, a, b] = ['focal', 'center', 'a', 'b'].map((name) =>
    gl.getUniformLocation(program, name),
  );
  return (image, width, height, { fx, fy, principal }, D) => {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(focal, fx, fy);
    gl.uniform2fv(center, principal);
    gl.uniform4fv(a, D.slice(0, 4));
    gl.uniform4fv(b, D.slice(4));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return canvas;
  };
}

let render;
// Consume synchronously. The next draw reuses the same surface.
export function rectifiedSource(image, width, height, profile, optical = scaledIntrinsics(profile, width, height)) {
  render ??= createPass();
  return render(image, width, height, optical, profile.D);
}

export function drawRectified(ctx, image, profile) {
  const { width, height } = ctx.canvas;
  const optical = scaledIntrinsics(profile, width, height);
  ctx.drawImage(rectifiedSource(image, width, height, profile, optical), 0, 0);
  return optical;
}
