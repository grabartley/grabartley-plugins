import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;
import net.runelite.cache.*;
import net.runelite.cache.definitions.*;
import net.runelite.cache.definitions.loaders.*;
import net.runelite.cache.fs.*;
import net.runelite.cache.region.*;

/** Turns an area of the game map into one file of coloured, textured triangles. */
class MapExport {
  static class Bucket {
    ByteArrayOutputStream p = new ByteArrayOutputStream();
    int n;
    ByteBuffer v = ByteBuffer.allocate(28).order(ByteOrder.LITTLE_ENDIAN);

    void add(
        float x,
        float y,
        float z,
        float nx,
        float ny,
        float nz,
        int rgb,
        int alpha,
        float u,
        float w) {
      v.clear();
      v.putFloat(x).putFloat(y).putFloat(z);
      v.put((byte) Math.round(nx * 127))
          .put((byte) Math.round(ny * 127))
          .put((byte) Math.round(nz * 127))
          .put((byte) 0);
      v.put((byte) (rgb >> 16))
          .put((byte) (rgb >> 8))
          .put((byte) rgb)
          .put((byte) alpha)
          .putFloat(u)
          .putFloat(w);
      p.write(v.array(), 0, 28);
      n++;
    }
  }

  static void writeBuckets(String name, Map<String, Bucket> m, String extra) throws IOException {
    StringBuilder j = new StringBuilder("{\"groups\":[");
    int off = 0;
    String sep = "";
    try (OutputStream o =
        new BufferedOutputStream(Files.newOutputStream(GameCache.out.resolve(name + ".bin")))) {
      for (var e : m.entrySet()) {
        j.append(sep)
            .append("{\"key\":\"")
            .append(e.getKey())
            .append("\",\"start\":")
            .append(off)
            .append(",\"count\":")
            .append(e.getValue().n)
            .append("}");
        sep = ",";
        off += e.getValue().n;
        e.getValue().p.writeTo(o);
      }
    }
    Files.writeString(GameCache.out.resolve(name + ".json"), j + "]" + extra + "}");
    System.out.println(name + " triangles " + off / 3);
  }

  static class Seen {
    Map<Integer, Region> r = new HashMap<>();

    Region at(int wx, int wy) throws IOException {
      int id = (wx >> 6) << 8 | (wy >> 6);
      if (r.containsKey(id)) return r.get(id);
      Region reg = null;
      try {
        ArchiveFiles f = GameCache.files(IndexType.MAPS, id);
        if (f != null) {
          reg = new Region(id);
          reg.loadTerrain(new MapLoader().load(wx >> 6, wy >> 6, f.findFile(0).getContents()));
          reg.loadLocations(
              new LocationsLoader().load(wx >> 6, wy >> 6, f.findFile(1).getContents()));
        }
      } catch (Throwable t) {
        System.out.println("region " + id + " " + t);
        reg = null;
      }
      r.put(id, reg);
      return reg;
    }

    int h(int z, int x, int y) throws IOException {
      Region q = at(x, y);
      return q == null ? 0 : q.getTileHeight(z, x & 63, y & 63);
    }
  }

  static final int[][] PTS = {
    {1, 3, 5, 7},
    {1, 3, 5, 7},
    {1, 3, 5, 7},
    {1, 3, 5, 7, 6},
    {1, 3, 5, 7, 6},
    {1, 3, 5, 7, 6},
    {1, 3, 5, 7, 6},
    {1, 3, 5, 7, 2, 6},
    {1, 3, 5, 7, 2, 8},
    {1, 3, 5, 7, 2, 8},
    {1, 3, 5, 7, 11, 12},
    {1, 3, 5, 7, 11, 12},
    {1, 3, 5, 7, 13, 14}
  };
  static final int[][] TRI = {
    {0, 1, 2, 3, 0, 0, 1, 3},
    {1, 1, 2, 3, 1, 0, 1, 3},
    {0, 1, 2, 3, 1, 0, 1, 3},
    {0, 0, 1, 2, 0, 0, 2, 4, 1, 0, 4, 3},
    {0, 0, 1, 4, 0, 0, 4, 3, 1, 1, 2, 4},
    {0, 0, 4, 3, 1, 0, 1, 2, 1, 0, 2, 4},
    {0, 1, 2, 4, 1, 0, 1, 4, 1, 0, 4, 3},
    {0, 4, 1, 2, 0, 4, 2, 5, 1, 0, 4, 5, 1, 0, 5, 3},
    {0, 4, 1, 2, 0, 4, 2, 3, 0, 4, 3, 5, 1, 0, 4, 5},
    {0, 0, 4, 5, 1, 4, 1, 2, 1, 4, 2, 3, 1, 4, 3, 5},
    {0, 0, 1, 5, 0, 1, 4, 5, 0, 1, 2, 4, 1, 0, 5, 3, 1, 5, 4, 3, 1, 4, 2, 3},
    {1, 0, 1, 5, 1, 1, 4, 5, 1, 1, 2, 4, 0, 0, 5, 3, 0, 5, 4, 3, 0, 4, 2, 3},
    {1, 0, 5, 4, 1, 0, 1, 5, 0, 0, 4, 3, 0, 4, 5, 3, 0, 5, 2, 3, 0, 1, 2, 5}
  };
  static final float[][] PX = {
    null,
    {0, 0},
    {.5f, 0},
    {1, 0},
    {1, .5f},
    {1, 1},
    {.5f, 1},
    {0, 1},
    {0, .5f},
    {.5f, .25f},
    {.75f, .5f},
    {.5f, .75f},
    {.25f, .5f},
    {.25f, .25f},
    {.75f, .25f},
    {.75f, .75f},
    {.25f, .75f}
  };

  private static UnderlayManager um;
  private static OverlayManager om;
  private static ObjectManager ob;

  private static void loadDefinitions() throws IOException {
    if (um != null) return;
    um = new UnderlayManager(GameCache.store);
    um.load();
    om = new OverlayManager(GameCache.store);
    om.load();
    ob = new ObjectManager(GameCache.store);
    ob.load();
  }

  static void map(String name, int cx, int cy, int R) throws Exception {
    Seen s = new Seen();
    Map<String, Bucket> m = new TreeMap<>();
    int objects = build(s, m, cx, cy, R), x0 = cx - R, y0 = cy - R, N = 2 * R;
    ByteBuffer hb = ByteBuffer.allocate(4 * (N + 1) * (N + 1)).order(ByteOrder.LITTLE_ENDIAN);
    for (int k = 0; k <= N; k++)
      for (int i = 0; i <= N; i++) hb.putFloat(-s.h(0, x0 + i, y0 + k) / 128f);
    Files.write(GameCache.out.resolve(name + ".height"), hb.array());
    writeBuckets(
        name, m, ",\"cx\":" + cx + ",\"cy\":" + cy + ",\"R\":" + R + ",\"objects\":" + objects);
  }

  /** Fills the buckets with the ground and objects of a square, and returns how many objects. */
  static int build(Seen s, Map<String, Bucket> m, int cx, int cy, int R) throws Exception {
    loadDefinitions();
    int x0 = cx - R, y0 = cy - R, N = 2 * R;
    float[][] heights = new float[N + 1][N + 1];
    StringBuilder grass = new StringBuilder();
    for (int z = 0; z < 4; z++) {
      int[][] under = new int[N + 1][N + 1];
      for (int i = 0; i <= N; i++)
        for (int k = 0; k <= N; k++) {
          double hu = 0, sa = 0, li = 0, mu = 0;
          int c = 0;
          for (int a = -3; a < 3; a++)
            for (int b = -3; b < 3; b++) {
              Region r = s.at(x0 + i + a, y0 + k + b);
              if (r == null) continue;
              int u = r.getUnderlayId(z, x0 + i + a & 63, y0 + k + b & 63);
              if (u <= 0) continue;
              UnderlayDefinition d = um.provide(u - 1);
              if (d == null) continue;
              hu += d.getHue();
              sa += d.getSaturation();
              li += d.getLightness();
              mu += d.getHueMultiplier();
              c++;
            }
          under[i][k] = c == 0 || mu == 0 ? -1 : hsl8(hu * 256 / mu, sa / c, li / c);
        }
      for (int i = 0; i < N; i++)
        for (int k = 0; k < N; k++) {
          int wx = x0 + i, wy = y0 + k;
          Region r = s.at(wx, wy);
          if (r == null) continue;
          if (z == 0) heights[i][k] = -s.h(0, wx, wy) / 128f;
          int u = r.getUnderlayId(z, wx & 63, wy & 63), o = r.getOverlayId(z, wx & 63, wy & 63);
          if (u <= 0 && o <= 0) continue;
          int shape = o > 0 ? r.getOverlayPath(z, wx & 63, wy & 63) + 1 : 0,
              rot = r.getOverlayRotation(z, wx & 63, wy & 63);
          if (shape > 12) shape = 1;
          OverlayDefinition od = o > 0 ? om.provide(o - 1) : null;
          int oc = -1, ot = -1;
          if (od != null) {
            ot = od.getTexture();
            oc =
                od.getRgbColor() == 0xff00ff
                    ? -1
                    : hsl8(od.getHue(), od.getSaturation(), od.getLightness());
          }
          float h00 = -s.h(z, wx, wy) / 128f,
              h10 = -s.h(z, wx + 1, wy) / 128f,
              h11 = -s.h(z, wx + 1, wy + 1) / 128f,
              h01 = -s.h(z, wx, wy + 1) / 128f;
          int[] pts = PTS[shape], tri = TRI[shape];
          float[][] pos = new float[pts.length][];
          for (int q = 0; q < pts.length; q++) {
            int v = pts[q];
            if ((v & 1) == 0 && v <= 8) v = (v - rot - rot - 1 & 7) + 1;
            if (v > 8 && v <= 12) v = (v - 9 - rot & 3) + 9;
            if (v > 12) v = (v - 13 - rot & 3) + 13;
            float px = PX[v][0], py = PX[v][1];
            float h =
                h00 * (1 - px) * (1 - py)
                    + h10 * px * (1 - py)
                    + h11 * px * py
                    + h01 * (1 - px) * py;
            pos[q] = new float[] {px, py, h};
          }
          for (int q = 0; q < tri.length; q += 4) {
            boolean ov = tri[q] == 1;
            int[] id = {tri[q + 1], tri[q + 2], tri[q + 3]};
            for (int e = 0; e < 3; e++) if (id[e] < 4) id[e] = id[e] - rot & 3;
            if (ov && ot < 0 && oc < 0) continue;
            if (!ov && u <= 0) continue;
            String key = ov && ot >= 0 ? "t" + ot : "g";
            if (ov && ot >= 0) GameCache.usedTextures.add(ot);
            Bucket b = m.computeIfAbsent(key, x -> new Bucket());
            float[][] P = new float[3][];
            for (int e = 0; e < 3; e++) {
              float[] w = pos[id[e]];
              P[e] = new float[] {i + w[0] - R, w[2], -(k + w[1] - R)};
            }
            double ax = P[1][0] - P[0][0],
                ay = P[1][1] - P[0][1],
                az = P[1][2] - P[0][2],
                bx = P[2][0] - P[0][0],
                by = P[2][1] - P[0][1],
                bz = P[2][2] - P[0][2];
            double nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
            boolean flip = ny < 0;
            int[] ord = flip ? new int[] {0, 2, 1} : new int[] {0, 1, 2};
            for (int e : ord) {
              float[] w = pos[id[e]];
              int gx = i + Math.round(w[0]), gy = k + Math.round(w[1]);
              float[] n =
                  GameCache.norm(
                      -(-s.h(z, x0 + gx + 1, y0 + gy) + s.h(z, x0 + gx - 1, y0 + gy)) / 256.0,
                      1,
                      (-s.h(z, x0 + gx, y0 + gy + 1) + s.h(z, x0 + gx, y0 + gy - 1)) / 256.0);
              int col = ov ? (ot >= 0 ? 0xffffff : oc) : under[Math.min(gx, N)][Math.min(gy, N)];
              if (col < 0) col = under[i][k] < 0 ? 0x444444 : under[i][k];
              b.add(P[e][0], P[e][1], P[e][2], n[0], n[1], n[2], col, ov ? 255 : 254, w[0], w[1]);
            }
          }
        }
    }
    int objects = 0;
    Map<Long, Integer> wall = new HashMap<>();
    List<Location> locs = new ArrayList<>();
    for (int rx = x0 >> 6; rx <= x0 + N >> 6; rx++)
      for (int ry = y0 >> 6; ry <= y0 + N >> 6; ry++) {
        Region r = s.at(rx << 6, ry << 6);
        if (r != null) locs.addAll(r.getLocations());
      }
    for (Location l : locs)
      if (l.getType() <= 3) {
        ObjectDefinition d = def(ob, l.getId());
        if (d != null) wall.put(key(l), d.getDecorDisplacement());
      }
    for (Location l : locs) {
      int wx = l.getPosition().getX(), wy = l.getPosition().getY(), z = l.getPosition().getZ();
      if (wx < x0 || wy < y0 || wx >= x0 + N || wy >= y0 + N) continue;
      ObjectDefinition d = def(ob, l.getId());
      if (d == null || d.getObjectModels() == null) continue;
      int t = l.getType(), o = l.getOrientation();
      objects++;
      int dd = wall.getOrDefault(key(l), 16);
      try {
        if (t == 2) {
          loc(m, s, d, 2, o + 4, wx, wy, z, x0, y0, R, 0, 0, 0);
          loc(m, s, d, 2, o + 1 & 3, wx, wy, z, x0, y0, R, 0, 0, 0);
        } else if (t == 5)
          loc(
              m,
              s,
              d,
              4,
              o,
              wx,
              wy,
              z,
              x0,
              y0,
              R,
              dd * new int[] {1, 0, -1, 0}[o],
              dd * new int[] {0, -1, 0, 1}[o],
              0);
        else if (t == 6)
          loc(
              m,
              s,
              d,
              4,
              o + 4,
              wx,
              wy,
              z,
              x0,
              y0,
              R,
              dd / 2 * new int[] {1, -1, -1, 1}[o],
              dd / 2 * new int[] {-1, -1, 1, 1}[o],
              0);
        else if (t == 7) loc(m, s, d, 4, (o + 2 & 3) + 4, wx, wy, z, x0, y0, R, 0, 0, 0);
        else if (t == 8) {
          loc(
              m,
              s,
              d,
              4,
              o + 4,
              wx,
              wy,
              z,
              x0,
              y0,
              R,
              dd / 2 * new int[] {1, -1, -1, 1}[o],
              dd / 2 * new int[] {-1, -1, 1, 1}[o],
              0);
          loc(m, s, d, 4, (o + 2 & 3) + 4, wx, wy, z, x0, y0, R, 0, 0, 0);
        } else if (t == 11) loc(m, s, d, 10, o, wx, wy, z, x0, y0, R, 0, 0, 1);
        else loc(m, s, d, t, o, wx, wy, z, x0, y0, R, 0, 0, 0);
      } catch (Throwable e) {
        System.out.println("object " + l.getId() + " type " + t + " " + e);
      }
    }
    return objects;
  }

  static long key(Location l) {
    return ((long) l.getPosition().getZ() << 40)
        | ((long) l.getPosition().getX() << 20)
        | l.getPosition().getY();
  }

  static int hsl8(double h, double s, double l) {
    int hh = (int) h & 255,
        ss = (int) Math.max(0, Math.min(255, s)),
        ll = (int) Math.max(0, Math.min(255, l));
    if (ll > 179) ss /= 2;
    if (ll > 192) ss /= 2;
    if (ll > 217) ss /= 2;
    if (ll > 243) ss /= 2;
    return GameCache.rgb((hh >> 2) << 10 | (ss >> 5) << 7 | ll >> 1);
  }

  static ObjectDefinition def(ObjectManager ob, int id) {
    ObjectDefinition d = ob.getObject(id);
    if (d != null && d.getObjectModels() == null && d.getConfigChangeDest() != null)
      for (int c : d.getConfigChangeDest())
        if (c >= 0) {
          ObjectDefinition e = ob.getObject(c);
          if (e != null && e.getObjectModels() != null) return e;
        }
    return d;
  }

  static void loc(
      Map<String, Bucket> m,
      Seen s,
      ObjectDefinition d,
      int type,
      int o,
      int wx,
      int wy,
      int z,
      int x0,
      int y0,
      int R,
      int ox,
      int oy,
      int diag)
      throws Exception {
    int[] ids = d.getObjectModels(), types = d.getObjectTypes();
    List<ModelDefinition> parts = new ArrayList<>();
    if (types == null) {
      if (type != 10) return;
      for (int i : ids) parts.add(GameCache.model(i));
    } else
      for (int i = 0; i < types.length; i++)
        if (types[i] == type) {
          parts.add(GameCache.model(ids[i]));
          break;
        }
    int sx = d.getSizeX(), sy = d.getSizeY();
    if ((o & 1) == 1) {
      int q = sx;
      sx = sy;
      sy = q;
    }
    int ax = wx + (sx >> 1), bx = wx + (sx + 1 >> 1), ay = wy + (sy >> 1), by = wy + (sy + 1 >> 1);
    int base = s.h(z, ax, ay) + s.h(z, bx, ay) + s.h(z, ax, by) + s.h(z, bx, by) >> 2;
    float px = (wx - x0 - R) + sx / 2f, py = (wy - y0 - R) + sy / 2f;
    for (ModelDefinition q : parts) {
      if (q == null) continue;
      q.computeTextureUVCoordinates();
      int n = q.vertexCount;
      int[] X = q.vertexX, Y = q.vertexY, Z = q.vertexZ;
      boolean mirror = d.isRotated() ^ o > 3;
      if (mirror) for (int i = 0; i < n; i++) Z[i] = -Z[i];
      if (type == 4 && o > 3)
        for (int i = 0; i < n; i++) {
          double c = Math.sqrt(.5);
          int a = X[i], b = Z[i];
          X[i] = (int) Math.round(b * c + a * c) + 45;
          Z[i] = (int) Math.round(b * c - a * c) - 45;
        }
      for (int k = 0; k < (o & 3); k++)
        for (int i = 0; i < n; i++) {
          int a = X[i];
          X[i] = Z[i];
          Z[i] = -a;
        }
      GameCache.recolor(
          q,
          d.getRecolorToFind(),
          d.getRecolorToReplace(),
          d.getRetextureToFind(),
          d.getTextureToReplace());
      for (int i = 0; i < n; i++) {
        X[i] = X[i] * d.getModelSizeX() / 128 + d.getOffsetX();
        Y[i] = Y[i] * d.getModelSizeHeight() / 128 + d.getOffsetHeight();
        Z[i] = Z[i] * d.getModelSizeY() / 128 + d.getOffsetY();
      }
      if (diag == 1)
        for (int i = 0; i < n; i++) {
          double c = Math.sqrt(.5);
          int a = X[i], b = Z[i];
          X[i] = (int) Math.round(b * c + a * c);
          Z[i] = (int) Math.round(b * c - a * c);
        }
      int minY = 0;
      for (int i = 0; i < n; i++) minY = Math.min(minY, Y[i]);
      int cg = d.getContouredGround();
      float[][] P = new float[n][];
      for (int i = 0; i < n; i++) {
        double vx = px + (X[i] + ox) / 128.0, vy = py + (Z[i] + oy) / 128.0;
        double yy = Y[i];
        if (cg >= 0) {
          double gx = vx + R + x0, gy = vy + R + y0;
          int fx = (int) Math.floor(gx), fy = (int) Math.floor(gy);
          double tx = gx - fx, ty = gy - fy;
          double h =
              (s.h(z, fx, fy) * (1 - tx) + s.h(z, fx + 1, fy) * tx) * (1 - ty)
                  + (s.h(z, fx, fy + 1) * (1 - tx) + s.h(z, fx + 1, fy + 1) * tx) * ty;
          double w =
              cg == 0
                  ? 1
                  : minY == 0 ? 0 : Math.max(0, 1 - (double) Y[i] / minY * 65536 / (cg * 256.0));
          yy += w * (h - base);
        }
        P[i] = new float[] {(float) vx, (float) (-(yy + base) / 128.0), (float) -vy};
      }
      emit(m, q, P, mirror);
    }
  }

  static void emit(Map<String, Bucket> m, ModelDefinition q, float[][] P, boolean flip) {
    int F = q.faceCount;
    float[][] fn = new float[F][];
    float[][] vn = new float[P.length][3];
    for (int f = 0; f < F; f++) {
      float[] a = P[q.faceIndices1[f]],
          b = P[flip ? q.faceIndices3[f] : q.faceIndices2[f]],
          c = P[flip ? q.faceIndices2[f] : q.faceIndices3[f]];
      double ux = b[0] - a[0],
          uy = b[1] - a[1],
          uz = b[2] - a[2],
          wx = c[0] - a[0],
          wy = c[1] - a[1],
          wz = c[2] - a[2];
      fn[f] = GameCache.norm(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
      if (q.faceRenderTypes == null || (q.faceRenderTypes[f] & 1) == 0)
        for (int v : new int[] {q.faceIndices1[f], q.faceIndices2[f], q.faceIndices3[f]})
          for (int k = 0; k < 3; k++) vn[v][k] += fn[f][k];
    }
    for (int f = 0; f < F; f++) {
      int rt = q.faceRenderTypes == null ? 0 : q.faceRenderTypes[f];
      int tx = q.faceTextures == null ? -1 : q.faceTextures[f];
      int al = q.faceTransparencies == null ? 0 : q.faceTransparencies[f] & 255;
      if (tx < 0 && rt >= 2) continue;
      if (al >= 250) continue;
      if (tx >= 0) GameCache.usedTextures.add(tx);
      Bucket b = m.computeIfAbsent(tx >= 0 ? "t" + tx : al > 0 ? "a" : "c", x -> new Bucket());
      int[] v =
          flip
              ? new int[] {q.faceIndices1[f], q.faceIndices3[f], q.faceIndices2[f]}
              : new int[] {q.faceIndices1[f], q.faceIndices2[f], q.faceIndices3[f]};
      int[] uv = flip ? new int[] {0, 2, 1} : new int[] {0, 1, 2};
      for (int k = 0; k < 3; k++) {
        float[] nn = (rt & 1) == 1 ? fn[f] : GameCache.norm(vn[v[k]][0], vn[v[k]][1], vn[v[k]][2]);
        float[]
            U = tx >= 0 && q.faceTextureUCoordinates != null ? q.faceTextureUCoordinates[f] : null,
            V = tx >= 0 && q.faceTextureVCoordinates != null ? q.faceTextureVCoordinates[f] : null;
        b.add(
            P[v[k]][0],
            P[v[k]][1],
            P[v[k]][2],
            nn[0],
            nn[1],
            nn[2],
            tx >= 0 ? 0xffffff : GameCache.rgb(q.faceColors[f]),
            255 - al,
            U == null ? 0 : U[uv[k]],
            V == null ? 0 : V[uv[k]]);
      }
    }
  }
}
