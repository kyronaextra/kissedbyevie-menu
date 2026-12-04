/* Byte-mode QR (ECC M, versions 1–10). No network, no dependencies. */
(function (root) {
  'use strict';

  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initField() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  /* Level M only. [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] */
  var BLOCKS = {
    1: [10, 1, 16, 0, 0],
    2: [16, 1, 28, 0, 0],
    3: [26, 1, 44, 0, 0],
    4: [18, 2, 32, 0, 0],
    5: [24, 2, 43, 0, 0],
    6: [16, 4, 27, 0, 0],
    7: [18, 4, 31, 0, 0],
    8: [22, 2, 38, 2, 39],
    9: [22, 3, 36, 2, 37],
    10: [26, 4, 43, 1, 44]
  };
  var ALIGN = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50]
  };

  function dataCodewords(version) {
    var b = BLOCKS[version];
    return b[1] * b[2] + b[3] * b[4];
  }

  function rsGenerator(ecLen) {
    var poly = [1];
    for (var i = 0; i < ecLen; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    var gen = rsGenerator(ecLen);
    var res = data.concat(new Array(ecLen).fill(0));
    for (var i = 0; i < data.length; i++) {
      var factor = res[i];
      if (!factor) continue;
      for (var j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], factor);
    }
    return res.slice(data.length);
  }

  function pushBits(bits, value, len) {
    for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }

  function bytesFor(text) {
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c > 255) throw new Error('QR text must be bytes');
      out.push(c);
    }
    return out;
  }

  function chooseVersion(byteLen) {
    for (var v = 1; v <= 10; v++) {
      var capacityBits = dataCodewords(v) * 8;
      var countBits = v < 10 ? 8 : 16;
      var need = 4 + countBits + byteLen * 8;
      if (need <= capacityBits) return v;
    }
    throw new Error('Payment QR is too long');
  }

  function dataBits(bytes, version) {
    var bits = [];
    var countBits = version < 10 ? 8 : 16;
    pushBits(bits, 0b0100, 4);
    pushBits(bits, bytes.length, countBits);
    bytes.forEach(function (b) { pushBits(bits, b, 8); });
    var capacity = dataCodewords(version) * 8;
    var term = Math.min(4, Math.max(0, capacity - bits.length));
    for (var i = 0; i < term; i++) bits.push(0);
    /* Pad to a codeword boundary. A full extra 0 byte is used when the stream
       is already aligned and one codeword of room remains, matching the
       widely scanned layout produced by segno. */
    var room = capacity - bits.length;
    var padBits = bits.length % 8 === 0 ? (room >= 8 ? 8 : 0) : (8 - (bits.length % 8));
    if (padBits > room) padBits = room - (room % 8);
    for (var p = 0; p < padBits; p++) bits.push(0);
    var pads = [0xec, 0x11];
    var pi = 0;
    while (bits.length < capacity) {
      pushBits(bits, pads[pi], 8);
      pi ^= 1;
    }
    var words = [];
    for (var k = 0; k < bits.length; k += 8) {
      var v = 0;
      for (var b = 0; b < 8; b++) v = (v << 1) | bits[k + b];
      words.push(v);
    }
    return words;
  }

  function interleave(words, version) {
    var spec = BLOCKS[version];
    var ec = spec[0];
    var blocks = [];
    var offset = 0;
    function take(count, dataLen) {
      for (var i = 0; i < count; i++) {
        var data = words.slice(offset, offset + dataLen);
        offset += dataLen;
        blocks.push({ data: data, ec: rsRemainder(data, ec) });
      }
    }
    take(spec[1], spec[2]);
    take(spec[3], spec[4]);
    var out = [];
    var maxData = Math.max(spec[2], spec[4] || 0);
    for (var i = 0; i < maxData; i++) {
      blocks.forEach(function (block) { if (i < block.data.length) out.push(block.data[i]); });
    }
    for (var j = 0; j < ec; j++) {
      blocks.forEach(function (block) { out.push(block.ec[j]); });
    }
    return out;
  }

  function empty(n) {
    var rows = [];
    for (var r = 0; r < n; r++) rows.push(new Array(n).fill(0));
    return rows;
  }

  function paintFinder(matrix, reserved, row, col) {
    for (var r = -1; r <= 7; r++) {
      for (var c = -1; c <= 7; c++) {
        var y = row + r;
        var x = col + c;
        if (y < 0 || x < 0 || y >= matrix.length || x >= matrix.length) continue;
        reserved[y][x] = 1;
        var on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        matrix[y][x] = on ? 1 : 0;
      }
    }
  }

  function paintAlign(matrix, reserved, cx, cy) {
    for (var r = -2; r <= 2; r++) {
      for (var c = -2; c <= 2; c++) {
        reserved[cy + r][cx + c] = 1;
        matrix[cy + r][cx + c] = (Math.max(Math.abs(r), Math.abs(c)) !== 1) ? 1 : 0;
      }
    }
  }

  function formatBits(mask) {
    var data = mask; /* ECC M is 00 */
    var rem = data << 10;
    for (var i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
  }

  function versionBits(version) {
    var rem = version << 12;
    for (var i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (version << 12) | (rem & 0xfff);
  }

  function bitAt(value, i) {
    return (value >>> i) & 1;
  }

  function drawFormat(matrix, reserved, bits) {
    var n = matrix.length;
    var coords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
      [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    var other = [
      [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8], [n - 8, 8],
      [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1]
    ];
    for (var i = 0; i < 15; i++) {
      var bit = bitAt(bits, i);
      matrix[coords[i][1]][coords[i][0]] = bit;
      reserved[coords[i][1]][coords[i][0]] = 1;
      matrix[other[i][1]][other[i][0]] = bit;
      reserved[other[i][1]][other[i][0]] = 1;
    }
  }

  function drawVersion(matrix, reserved, version) {
    if (version < 7) return;
    var bits = versionBits(version);
    var n = matrix.length;
    for (var i = 0; i < 18; i++) {
      var bit = bitAt(bits, i);
      var a = n - 11 + (i % 3);
      var b = Math.floor(i / 3);
      matrix[b][a] = bit;
      reserved[b][a] = 1;
      matrix[a][b] = bit;
      reserved[a][b] = 1;
    }
  }

  function reserveFormat(reserved) {
    var n = reserved.length;
    for (var i = 0; i < 9; i++) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
    for (var j = 0; j < 8; j++) {
      reserved[8][n - 1 - j] = 1;
      reserved[n - 1 - j][8] = 1;
    }
  }

  function buildBase(version) {
    var n = 21 + 4 * (version - 1);
    var matrix = empty(n);
    var reserved = empty(n);
    paintFinder(matrix, reserved, 0, 0);
    paintFinder(matrix, reserved, 0, n - 7);
    paintFinder(matrix, reserved, n - 7, 0);
    for (var i = 0; i < n; i++) {
      if (!reserved[6][i]) { matrix[6][i] = i % 2 === 0 ? 1 : 0; reserved[6][i] = 1; }
      if (!reserved[i][6]) { matrix[i][6] = i % 2 === 0 ? 1 : 0; reserved[i][6] = 1; }
    }
    var centers = ALIGN[version];
    var last = centers.length - 1;
    for (var a = 0; a < centers.length; a++) {
      for (var b = 0; b < centers.length; b++) {
        if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) continue;
        paintAlign(matrix, reserved, centers[b], centers[a]);
      }
    }
    matrix[n - 8][8] = 1;
    reserved[n - 8][8] = 1;
    reserveFormat(reserved);
    drawVersion(matrix, reserved, version);
    return { matrix: matrix, reserved: reserved };
  }

  function placeData(matrix, reserved, codewords) {
    var bits = [];
    codewords.forEach(function (word) { pushBits(bits, word, 8); });
    var n = matrix.length;
    var idx = 0;
    for (var right0 = n - 1; right0 > 0; right0 -= 2) {
      var right = right0 <= 6 ? right0 - 1 : right0;
      for (var vertical = 0; vertical < n; vertical++) {
        for (var z = 0; z < 2; z++) {
          var j = right - z;
          if (j < 0) continue;
          var upwards = (right & 2) === 0;
          if (j < 6) upwards = !upwards;
          var i = upwards ? n - 1 - vertical : vertical;
          if (reserved[i][j]) continue;
          matrix[i][j] = idx < bits.length ? bits[idx] : 0;
          idx++;
        }
      }
    }
  }

  function maskOf(mask, row, col) {
    if (mask === 0) return (row + col) % 2 === 0;
    if (mask === 1) return row % 2 === 0;
    if (mask === 2) return col % 3 === 0;
    if (mask === 3) return (row + col) % 3 === 0;
    if (mask === 4) return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    if (mask === 5) return ((row * col) % 2) + ((row * col) % 3) === 0;
    if (mask === 6) return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }

  function applyMask(matrix, reserved, mask) {
    var n = matrix.length;
    var out = empty(n);
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        var bit = matrix[r][c];
        if (!reserved[r][c] && maskOf(mask, r, c)) bit ^= 1;
        out[r][c] = bit;
      }
    }
    return out;
  }

  function penalty(matrix) {
    var n = matrix.length;
    var score = 0;
    function runScore(line) {
      var s = 0;
      var run = 1;
      for (var i = 1; i < line.length; i++) {
        if (line[i] === line[i - 1]) run++;
        else {
          if (run >= 5) s += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) s += 3 + (run - 5);
      return s;
    }
    for (var r = 0; r < n; r++) score += runScore(matrix[r]);
    for (var c = 0; c < n; c++) {
      var col = [];
      for (var y = 0; y < n; y++) col.push(matrix[y][c]);
      score += runScore(col);
    }
    for (var y2 = 0; y2 < n - 1; y2++) {
      for (var x2 = 0; x2 < n - 1; x2++) {
        var v = matrix[y2][x2];
        if (v === matrix[y2][x2 + 1] && v === matrix[y2 + 1][x2] && v === matrix[y2 + 1][x2 + 1]) score += 3;
      }
    }
    function finderPenalty(line) {
      var s = 0;
      var pattern = [1, 0, 1, 1, 1, 0, 1];
      for (var i = 0; i <= line.length - 7; i++) {
        var ok = true;
        for (var k = 0; k < 7; k++) if (line[i + k] !== pattern[k]) ok = false;
        if (!ok) continue;
        var left = i >= 4 && line.slice(i - 4, i).every(function (b) { return b === 0; });
        var right = i + 11 <= line.length && line.slice(i + 7, i + 11).every(function (b) { return b === 0; });
        if (left || right) s += 40;
      }
      return s;
    }
    for (var r2 = 0; r2 < n; r2++) score += finderPenalty(matrix[r2]);
    for (var c2 = 0; c2 < n; c2++) {
      var col2 = [];
      for (var y3 = 0; y3 < n; y3++) col2.push(matrix[y3][c2]);
      score += finderPenalty(col2);
    }
    var dark = 0;
    for (var r3 = 0; r3 < n; r3++) for (var c3 = 0; c3 < n; c3++) dark += matrix[r3][c3];
    var pct = (dark * 100) / (n * n);
    score += 10 * Math.floor(Math.abs(pct - 50) / 5);
    return score;
  }

  function modulesFor(text, forcedMask) {
    var bytes = bytesFor(text);
    var version = chooseVersion(bytes.length);
    var words = interleave(dataBits(bytes, version), version);
    var base = buildBase(version);
    placeData(base.matrix, base.reserved, words);
    var best = null;
    var bestScore = Infinity;
    var bestMask = 0;
    var start = forcedMask == null ? 0 : forcedMask;
    var end = forcedMask == null ? 8 : forcedMask + 1;
    for (var mask = start; mask < end; mask++) {
      var masked = applyMask(base.matrix, base.reserved, mask);
      drawFormat(masked, base.reserved.map(function (row) { return row.slice(); }), formatBits(mask));
      var score = penalty(masked);
      if (score < bestScore) {
        bestScore = score;
        best = masked;
        bestMask = mask;
      }
    }
    return { modules: best, version: version, mask: bestMask };
  }

  function toSvg(text) {
    var made = modulesFor(text);
    var modules = made.modules;
    var n = modules.length;
    var quiet = 4;
    var size = n + quiet * 2;
    var d = '';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (modules[r][c]) d += 'M' + (c + quiet) + ' ' + (r + quiet) + 'h1v1h-1z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges" role="img" aria-label="USDC payment QR"><rect width="' + size + '" height="' + size + '" fill="#fff"/><path d="' + d + '" fill="#141018"/></svg>';
  }

  root.EVIE_USDC_QR = {
    modulesFor: modulesFor,
    toSvg: toSvg
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
