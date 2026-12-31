/* ==========================================================================
   FormSnap — Live WebGL Liquid Chrome & Emerald Magnetic Fluid Shader
   Touch & Mouse Reactive with Spring Physics + Smooth Canvas 2D Fallback
   ========================================================================== */
(function () {
  'use strict';

  const canvas = document.getElementById('fluid-bg-canvas');
  if (!canvas) return;

  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Interactive spring pointer state (normalized 0..1, bottom-left origin for GL)
  const pointer = {
    tx: 0.52,
    ty: 0.56,
    x: 0.52,
    y: 0.56,
    vx: 0,
    vy: 0,
    active: 0,
    targetActive: 0,
    lastSpawn: 0
  };

  // Ring buffer of up to 8 simultaneous ripples: [x, y, birthTime, strength]
  const MAX_RIPPLES = 8;
  const ripples = [];
  for (let i = 0; i < MAX_RIPPLES; i++) {
    ripples.push({ x: 0.5, y: 0.5, t: -10, s: 0 });
  }
  let rippleIdx = 0;
  let elapsed = 0;

  function spawnRipple(nx, ny, strength) {
    const r = ripples[rippleIdx];
    r.x = nx;
    r.y = ny;
    r.t = elapsed;
    r.s = strength;
    rippleIdx = (rippleIdx + 1) % MAX_RIPPLES;
  }

  function updateTarget(clientX, clientY, spawnStrength) {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const nx = Math.max(0, Math.min(1, clientX / w));
    const ny = Math.max(0, Math.min(1, 1 - clientY / h));
    const dx = nx - pointer.tx;
    const dy = ny - pointer.ty;
    const dist = Math.hypot(dx, dy);

    pointer.tx = nx;
    pointer.ty = ny;
    pointer.targetActive = 1;

    const now = performance.now();
    if (spawnStrength > 0) {
      spawnRipple(nx, ny, spawnStrength);
      pointer.lastSpawn = now;
    } else if (dist > 0.018 && now - pointer.lastSpawn > 75) {
      spawnRipple(nx, ny, Math.min(0.95, 0.28 + dist * 6.5));
      pointer.lastSpawn = now;
    }
  }

  window.addEventListener('mousemove', function (e) {
    updateTarget(e.clientX, e.clientY, 0);
  }, { passive: true });

  window.addEventListener('mousedown', function (e) {
    updateTarget(e.clientX, e.clientY, 1.15);
  }, { passive: true });

  window.addEventListener('touchstart', function (e) {
    if (e.touches && e.touches.length) {
      const t = e.touches[0];
      updateTarget(t.clientX, t.clientY, 1.3);
    }
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    if (e.touches && e.touches.length) {
      const t = e.touches[0];
      updateTarget(t.clientX, t.clientY, 0);
    }
  }, { passive: true });

  window.addEventListener('mouseleave', function () {
    pointer.targetActive = 0.15;
  }, { passive: true });

  // Spring physics tick
  function stepSpring(dt) {
    const k = 42.0;      // stiffness
    const damp = 8.4;    // damping
    const ax = (pointer.tx - pointer.x) * k;
    const ay = (pointer.ty - pointer.y) * k;
    pointer.vx = (pointer.vx + ax * dt) * Math.exp(-damp * dt);
    pointer.vy = (pointer.vy + ay * dt) * Math.exp(-damp * dt);
    pointer.x += pointer.vx * dt;
    pointer.y += pointer.vy * dt;
    pointer.active += (pointer.targetActive - pointer.active) * Math.min(1, dt * 4.5);
  }

  // Try WebGL first
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance'
  }) || canvas.getContext('experimental-webgl');

  if (gl) {
    initWebGL(gl);
  } else {
    initCanvasFallback();
  }

  function initWebGL(gl) {
    const vertSrc = `
      attribute vec2 a_pos;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const fragSrc = `
      precision highp float;

      uniform vec2 u_res;
      uniform float u_time;
      uniform vec2 u_mouse;
      uniform vec2 u_vel;
      uniform float u_active;
      uniform vec4 u_ripples[${MAX_RIPPLES}];

      // Smooth hash & 2D value noise
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      mat2 rot(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 m = rot(0.58);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = m * p * 2.02 + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return v;
      }

      // Heightfield of molten chrome + interactive magnetic fluid ripples
      float heightField(vec2 p, vec2 uv) {
        float t = u_time * 0.24;

        // Domain-warped liquid chrome flow
        vec2 q = vec2(
          fbm(p + vec2(0.0, t * 0.8)),
          fbm(p + vec2(5.2, -t * 0.65))
        );
        vec2 r = vec2(
          fbm(p + 2.35 * q + vec2(1.7, 9.2) + t * 0.32),
          fbm(p + 2.35 * q + vec2(8.3, 2.8) - t * 0.28)
        );
        float base = fbm(p + 2.2 * r);

        // Aspect-corrected pointer distance
        float aspect = u_res.x / max(u_res.y, 1.0);
        vec2 dp = (uv - u_mouse) * vec2(aspect, 1.0);
        float d = length(dp);

        // Magnetic liquid-mercury bulge + wave around cursor/finger
        float speed = clamp(length(u_vel) * 3.5, 0.0, 1.5);
        float wake = sin(d * 24.0 - u_time * 5.2) * exp(-d * 4.4) * (0.08 + speed * 0.09) * u_active;
        float bulge = exp(-d * d * 12.0) * 0.14 * u_active;

        // Expanding concentric ripples from touch/mouse trail
        float rip = 0.0;
        for (int i = 0; i < ${MAX_RIPPLES}; i++) {
          vec4 rp = u_ripples[i];
          float age = u_time - rp.z;
          if (age > 0.0 && age < 3.6 && rp.w > 0.01) {
            vec2 rd = (uv - rp.xy) * vec2(aspect, 1.0);
            float dist = length(rd);
            float radius = age * 0.34;
            float ring = dist - radius;
            float env = exp(-ring * ring * 95.0) * exp(-age * 1.15);
            rip += sin(ring * 52.0) * env * rp.w * 0.14;
          }
        }

        // Subtle fluid metallic ridges
        float ridge = sin((q.x * 4.2 + r.y * 3.6) * 3.14159) * 0.09;
        return base + ridge + wake + bulge + rip;
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_res;
        float aspect = u_res.x / max(u_res.y, 1.0);
        vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 2.55;

        // Compute surface normal via finite differences
        float e = 0.0085;
        float h  = heightField(p, uv);
        float hx = heightField(p + vec2(e, 0.0), uv + vec2(e / max(aspect, 1.0), 0.0) * 0.39);
        float hy = heightField(p + vec2(0.0, e), uv + vec2(0.0, e) * 0.39);
        vec3 n = normalize(vec3((h - hx) * 7.5, (h - hy) * 7.5, 1.0));

        vec3 viewDir = normalize(vec3((uv - 0.5) * vec2(aspect, 1.0) * 0.45, 1.0));
        vec3 refl = reflect(-viewDir, n);

        // Two moving studio key lights + interactive emerald cursor light
        vec3 l1 = normalize(vec3(0.62, 0.72, 0.55));
        vec3 l2 = normalize(vec3(-0.78, -0.35, 0.48));
        vec3 lCursor = normalize(vec3((u_mouse - uv) * vec2(aspect, 1.0) * 2.2, 0.45));

        float spec1 = pow(max(dot(reflect(-l1, n), viewDir), 0.0), 42.0);
        float spec2 = pow(max(dot(reflect(-l2, n), viewDir), 0.0), 28.0);
        float specC = pow(max(dot(reflect(-lCursor, n), viewDir), 0.0), 22.0);
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.1);

        // Iridescent metallic environment band from reflection vector
        float band = 0.5 + 0.5 * sin(refl.x * 5.2 + refl.y * 4.1 + u_time * 0.4);
        float band2 = 0.5 + 0.5 * cos(refl.y * 6.5 - refl.x * 3.2 - u_time * 0.3);

        // Deep void obsidian base (#040508)
        vec3 colVoid    = vec3(0.016, 0.020, 0.032);
        vec3 colChrome  = vec3(0.76, 0.85, 0.93);
        vec3 colSilver  = vec3(0.95, 0.98, 1.00);
        vec3 colEmerald = vec3(0.0, 0.961, 0.831);   // #00F5D4
        vec3 colCyan    = vec3(0.0, 0.733, 0.976);   // #00BBF9

        // Build molten liquid chrome surface
        float ridgeMask = smoothstep(0.42, 0.92, h);
        vec3 col = colVoid;
        col += mix(colVoid, vec3(0.04, 0.14, 0.18), ridgeMask) * 0.75;

        // Liquid emerald & cyan fluid veins caught inside chrome folds
        float emeraldVein = smoothstep(0.32, 0.88, band) * fresnel;
        float cyanVein    = smoothstep(0.28, 0.92, band2) * pow(fresnel, 0.85);
        col += colEmerald * emeraldVein * 0.56;
        col += colCyan    * cyanVein * 0.48;

        // Metallic chrome specular sheen
        col += colChrome * spec2 * 0.52;
        col += colSilver * spec1 * 0.82;
        col += colChrome * smoothstep(0.55, 0.98, dot(n, normalize(vec3(0.2, 0.35, 0.9)))) * 0.08;

        // Pointer/touch proximity emerald reflection pool
        vec2 dp = (uv - u_mouse) * vec2(aspect, 1.0);
        float pDist = length(dp);
        float cursorHalo = exp(-pDist * pDist * 9.0) * u_active;
        col += mix(colEmerald, colCyan, 0.35) * specC * (0.28 + cursorHalo * 0.45);
        col += colEmerald * cursorHalo * 0.085;

        // Gentle top/center dark framing so glass cards stay ultra crisp
        float vig = 1.0 - smoothstep(0.42, 1.18, length((uv - 0.5) * vec2(1.05, 1.12)));
        col *= mix(0.68, 1.02, vig);

        // Ultra-subtle animated micro-grain to eliminate banding
        float grain = (hash(gl_FragCoord.xy + fract(u_time * 13.7) * 100.0) - 0.5) * 0.022;
        col += grain;

        // Soft filmic clamp
        col = col / (1.0 + col * 0.28);
        col = max(col, colVoid * 0.92);

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('FormSnap shader compile warning:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      initCanvasFallback();
      return;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      initCanvasFallback();
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uMouse = gl.getUniformLocation(prog, 'u_mouse');
    const uVel = gl.getUniformLocation(prog, 'u_vel');
    const uActive = gl.getUniformLocation(prog, 'u_active');
    const uRipples = [];
    for (let i = 0; i < MAX_RIPPLES; i++) {
      uRipples.push(gl.getUniformLocation(prog, `u_ripples[${i}]`));
    }

    function resize() {
      // Cap DPR for silky 60fps across retina laptops & mobile GPUs
      const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      const scale = window.innerWidth < 768 ? 0.8 : 0.92;
      const w = Math.max(2, Math.floor(window.innerWidth * dpr * scale));
      const h = Math.max(2, Math.floor(window.innerHeight * dpr * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    }

    window.addEventListener('resize', resize, { passive: true });
    resize();

    // Gentle ambient opening ripple
    spawnRipple(0.5, 0.58, 0.72);
    let last = performance.now();

    function render(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      elapsed += prefersReduced ? dt * 0.25 : dt;

      stepSpring(dt);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, elapsed);
      gl.uniform2f(uMouse, pointer.x, pointer.y);
      gl.uniform2f(uVel, pointer.vx, pointer.vy);
      gl.uniform1f(uActive, pointer.active);

      for (let i = 0; i < MAX_RIPPLES; i++) {
        const r = ripples[i];
        gl.uniform4f(uRipples[i], r.x, r.y, r.t, r.s);
      }

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      requestAnimationFrame(render);
    }

    requestAnimationFrame(render);
  }

  // Smooth Canvas 2D liquid-chrome ribbon fallback
  function initCanvasFallback() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    function resize() {
      canvas.width = Math.max(2, window.innerWidth);
      canvas.height = Math.max(2, window.innerHeight);
    }
    window.addEventListener('resize', resize, { passive: true });
    resize();

    let last = performance.now();
    function render(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      elapsed += dt;
      stepSpring(dt);

      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#040508';
      ctx.fillRect(0, 0, w, h);

      // Soft liquid emerald/cyan lobes
      const lobes = [
        { x: w * (0.28 + 0.14 * Math.sin(elapsed * 0.32)), y: h * (0.3 + 0.1 * Math.cos(elapsed * 0.26)), r: Math.max(w, h) * 0.44, c: 'rgba(0, 245, 212, 0.16)' },
        { x: w * (0.74 + 0.12 * Math.cos(elapsed * 0.28)), y: h * (0.68 + 0.1 * Math.sin(elapsed * 0.3)), r: Math.max(w, h) * 0.42, c: 'rgba(0, 187, 249, 0.16)' },
        { x: pointer.x * w, y: (1 - pointer.y) * h, r: Math.max(w, h) * 0.28, c: 'rgba(200, 245, 242, 0.14)' }
      ];

      lobes.forEach(function (l) {
        const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
        g.addColorStop(0, l.c);
        g.addColorStop(1, 'rgba(4,5,8,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });

      // Ripple rings
      ripples.forEach(function (r) {
        const age = elapsed - r.t;
        if (age > 0 && age < 2.6 && r.s > 0.01) {
          const rad = age * Math.min(w, h) * 0.38;
          const alpha = Math.max(0, (1 - age / 2.6) * 0.32 * r.s);
          ctx.beginPath();
          ctx.arc(r.x * w, (1 - r.y) * h, rad, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(0, 245, 212, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });

      requestAnimationFrame(render);
    }

    requestAnimationFrame(render);
  }
})();
