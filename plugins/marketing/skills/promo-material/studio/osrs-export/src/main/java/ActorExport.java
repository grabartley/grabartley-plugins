import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;
import net.runelite.cache.*;
import net.runelite.cache.definitions.*;
import net.runelite.cache.definitions.loaders.*;
import net.runelite.cache.fs.*;

/** Turns a character's models and animations into one file of posed points. */
class ActorExport {
  static SequenceDefinition seq(int id) throws IOException {
    ArchiveFiles f =
        seqs == null
            ? seqs = GameCache.files(IndexType.CONFIGS, ConfigType.SEQUENCE.getId())
            : seqs;
    FSFile q = f.findFile(id);
    if (q == null) return null;
    SequenceLoader l = new SequenceLoader();
    l.configureForRevision(
        GameCache.store
            .getIndex(IndexType.CONFIGS)
            .getArchive(ConfigType.SEQUENCE.getId())
            .getRevision());
    return l.load(id, q.getContents());
  }

  static ArchiveFiles seqs;
  static Map<Integer, ArchiveFiles> frames = new HashMap<>();
  static Map<Integer, FramemapDefinition> maps = new HashMap<>();

  static void pose(ModelDefinition m, int frame) throws IOException {
    int arc = frame >> 16, fi = frame & 0xffff;
    if (!frames.containsKey(arc)) frames.put(arc, GameCache.files(IndexType.ANIMATIONS, arc));
    FSFile f = frames.get(arc) == null ? null : frames.get(arc).findFile(fi);
    if (f == null) return;
    byte[] b = f.getContents();
    int fm = (b[0] & 255) << 8 | b[1] & 255;
    if (!maps.containsKey(fm))
      maps.put(fm, new FramemapLoader().load(fm, GameCache.raw(IndexType.SKELETONS, fm)));
    FramemapDefinition k = maps.get(fm);
    FrameDefinition d = new FrameLoader().load(k, fi, b);
    ModelDefinition.animOffsetX = ModelDefinition.animOffsetY = ModelDefinition.animOffsetZ = 0;
    for (int i = 0; i < d.translatorCount; i++) {
      int q = d.indexFrameIds[i];
      m.animate(
          k.types[q], k.frameMaps[q], d.translator_x[i], d.translator_y[i], d.translator_z[i]);
    }
  }

  /** Every ordinary person in the game moves with the same skeleton, so they share emotes. */
  static boolean isHuman(int standing) throws IOException {
    return skeleton(standing) == 0;
  }

  /** The skeleton a clip was made for, or -1 when it has none. */
  private static int skeleton(int clip) throws IOException {
    SequenceDefinition sequence = clip < 0 ? null : seq(clip);
    if (sequence == null || sequence.getFrameIDs() == null) return -1;
    int frame = sequence.getFrameIDs()[0];
    ArchiveFiles archive = GameCache.files(IndexType.ANIMATIONS, frame >> 16);
    FSFile file = archive == null ? null : archive.findFile(frame & 0xffff);
    if (file == null) return -1;
    byte[] contents = file.getContents();
    return (contents[0] & 255) << 8 | contents[1] & 255;
  }

  static int[][] joints(ModelDefinition m) {
    try {
      var f = ModelDefinition.class.getDeclaredField("vertexGroups");
      f.setAccessible(true);
      return (int[][]) f.get(m);
    } catch (ReflectiveOperationException e) {
      throw new IllegalStateException(
          "This version of the cache library keeps its joints somewhere else", e);
    }
  }

  static ModelDefinition merge(List<ModelDefinition> ps) {
    ModelDefinition r = new ModelDefinition();
    int V = 0, F = 0;
    for (var p : ps) {
      V += p.vertexCount;
      F += p.faceCount;
    }
    r.vertexCount = V;
    r.faceCount = F;
    r.vertexX = new int[V];
    r.vertexY = new int[V];
    r.vertexZ = new int[V];
    r.packedVertexGroups = new int[V];
    r.faceIndices1 = new int[F];
    r.faceIndices2 = new int[F];
    r.faceIndices3 = new int[F];
    r.faceColors = new short[F];
    r.faceTextures = new short[F];
    r.faceRenderTypes = new byte[F];
    r.faceTransparencies = new byte[F];
    r.packedTransparencyVertexGroups = null;
    r.faceTextureUCoordinates = new float[F][];
    r.faceTextureVCoordinates = new float[F][];
    int v = 0, f = 0;
    for (var p : ps) {
      p.computeTextureUVCoordinates();
      System.arraycopy(p.vertexX, 0, r.vertexX, v, p.vertexCount);
      System.arraycopy(p.vertexY, 0, r.vertexY, v, p.vertexCount);
      System.arraycopy(p.vertexZ, 0, r.vertexZ, v, p.vertexCount);
      // ModelLoader has already unpacked the joints into vertexGroups and cleared
      // packedVertexGroups.
      int[][] joints = joints(p);
      if (joints != null)
        for (int g = 0; g < joints.length; g++)
          if (joints[g] != null) for (int i : joints[g]) r.packedVertexGroups[v + i] = g;
      for (int i = 0; i < p.faceCount; i++, f++) {
        r.faceIndices1[f] = p.faceIndices1[i] + v;
        r.faceIndices2[f] = p.faceIndices2[i] + v;
        r.faceIndices3[f] = p.faceIndices3[i] + v;
        r.faceColors[f] = p.faceColors[i];
        r.faceTextures[f] = p.faceTextures == null ? -1 : p.faceTextures[i];
        r.faceRenderTypes[f] = p.faceRenderTypes == null ? 0 : p.faceRenderTypes[i];
        r.faceTransparencies[f] = p.faceTransparencies == null ? 0 : p.faceTransparencies[i];
        if (p.faceTextureUCoordinates != null) {
          r.faceTextureUCoordinates[f] = p.faceTextureUCoordinates[i];
          r.faceTextureVCoordinates[f] = p.faceTextureVCoordinates[i];
        }
      }
      v += p.vertexCount;
    }
    return r;
  }

  static void actor(
      String name,
      List<ModelDefinition> parts,
      double width,
      double height,
      Map<String, Integer> clips)
      throws Exception {
    parts.removeIf(Objects::isNull);
    if (parts.isEmpty()) {
      System.out.println(name + " has no model");
      return;
    }
    ModelDefinition m = merge(parts);
    m.computeAnimationTables();
    ByteBuffer pose = ByteBuffer.allocate(m.vertexCount * 6).order(ByteOrder.LITTLE_ENDIAN);
    ByteArrayOutputStream poses = new ByteArrayOutputStream();
    put(pose, m, width, height);
    byte[] rest = pose.array().clone();
    poses.write(rest);
    int frame = 1, body = skeleton(clips.getOrDefault("stand", -1));
    StringJoiner json = new StringJoiner(",", "{", "}");
    json.add("\"rest\":{\"start\":0,\"lengths\":[1]}");
    for (var clip : clips.entrySet()) {
      SequenceDefinition sequence = clip.getValue() < 0 ? null : seq(clip.getValue());
      if (sequence == null || sequence.getFrameIDs() == null || sequence.getAnimMayaID() >= 0) {
        System.out.println(name + " cannot play " + clip);
        continue;
      }
      StringJoiner lengths = new StringJoiner(",", "[", "]");
      boolean moves = false;
      int first = frame;
      for (int i = 0; i < sequence.getFrameIDs().length; i++, frame++) {
        pose(m, sequence.getFrameIDs()[i]);
        put(pose, m, width, height);
        poses.write(pose.array());
        moves |= !Arrays.equals(rest, pose.array());
        m.resetAnim();
        lengths.add(String.valueOf(sequence.getFrameLengths()[i]));
      }
      if (!moves || body >= 0 && skeleton(clip.getValue()) != body)
        System.out.println(
            name + ": " + clip + " was made for another kind of body, use a different clip");
      json.add("\"" + clip.getKey() + "\":{\"start\":" + first + ",\"lengths\":" + lengths + "}");
    }
    String faces = faces(m);
    Files.writeString(
        GameCache.out.resolve(name + ".json"),
        "{\"name\":\""
            + name
            + "\",\"vertices\":"
            + m.vertexCount
            + ",\"faces\":"
            + faces
            + ",\"clips\":"
            + json
            + "}");
    Files.write(GameCache.out.resolve(name + ".bin"), poses.toByteArray());
    System.out.println(name + " frames " + frame);
  }

  private static String faces(ModelDefinition m) {
    StringJoiner faces = new StringJoiner(",", "[", "]");
    for (int f = 0; f < m.faceCount; f++) {
      int texture = m.faceTextures[f], transparency = m.faceTransparencies[f] & 255;
      if (texture < 0 && m.faceRenderTypes[f] >= 2 || transparency >= 250) continue;
      if (texture >= 0) GameCache.usedTextures.add(texture);
      StringJoiner face = new StringJoiner(",", "[", "]");
      for (int value :
          new int[] {
            m.faceIndices1[f],
            m.faceIndices2[f],
            m.faceIndices3[f],
            texture >= 0 ? 0xffffff : GameCache.rgb(m.faceColors[f]),
            texture,
            255 - transparency,
            m.faceRenderTypes[f] & 1
          }) face.add(String.valueOf(value));
      if (texture >= 0 && m.faceTextureUCoordinates[f] != null)
        for (int k = 0; k < 3; k++)
          face.add(String.valueOf(m.faceTextureUCoordinates[f][k]))
              .add(String.valueOf(m.faceTextureVCoordinates[f][k]));
      faces.add(face.toString());
    }
    return faces.toString();
  }

  static void put(ByteBuffer b, ModelDefinition m, double ws, double hs) {
    b.clear();
    for (int i = 0; i < m.vertexCount; i++)
      b.putShort((short) Math.round(m.vertexX[i] * ws))
          .putShort((short) Math.round(-m.vertexY[i] * hs))
          .putShort((short) Math.round(-m.vertexZ[i] * ws));
  }

  static Map<String, Integer> clips(String s) {
    Map<String, Integer> r = new LinkedHashMap<>();
    if (!s.equals("-"))
      for (String p : s.split(",")) {
        String[] q = p.split("=");
        r.put(q[0], Integer.parseInt(q[1]));
      }
    return r;
  }
}
