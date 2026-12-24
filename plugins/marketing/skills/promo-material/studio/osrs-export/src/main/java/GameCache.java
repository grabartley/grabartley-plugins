import java.io.*;
import java.nio.file.*;
import java.util.*;
import net.runelite.cache.*;
import net.runelite.cache.definitions.*;
import net.runelite.cache.definitions.loaders.*;
import net.runelite.cache.fs.*;
import net.runelite.cache.index.FileData;
import net.runelite.cache.models.*;

/**
 * Reads the game files RuneLite keeps on this computer. Archives are unpacked directly, because the
 * library refuses a cache whose index and data come from slightly different game versions.
 */
class GameCache {
  static Store store;
  static Path out;
  static final Set<Integer> usedTextures = new TreeSet<>();
  private static final double BRIGHTNESS = 0.7;
  private static final Map<Integer, byte[]> MODELS = new HashMap<>();

  static byte[] raw(IndexType t, int id) throws IOException {
    byte[] b = store.getStorage().load(t.getNumber(), id);
    return b == null ? null : Container.decompress(b, null).data;
  }

  static ArchiveFiles files(IndexType t, int id) throws IOException {
    Archive a = store.getIndex(t).getArchive(id);
    if (a == null) return null;
    byte[] b = store.getStorage().load(t.getNumber(), id);
    if (b == null) return null;
    ArchiveFiles f = new ArchiveFiles();
    for (FileData d : a.getFileData()) f.addFile(new FSFile(d.getId()));
    f.loadContents(Container.decompress(b, null).data);
    return f;
  }

  static ModelDefinition model(int id) throws IOException {
    byte[] b = MODELS.get(id);
    if (b == null) {
      b = raw(IndexType.MODELS, id);
      if (b == null) return null;
      MODELS.put(id, b);
    }
    return new ModelLoader().load(id, b);
  }

  static int rgb(int hsl) {
    return JagexColor.HSLtoRGB((short) hsl, BRIGHTNESS) & 0xffffff;
  }

  static float[] norm(double x, double y, double z) {
    double l = Math.sqrt(x * x + y * y + z * z);
    if (l == 0) return new float[] {0, 1, 0};
    return new float[] {(float) (x / l), (float) (y / l), (float) (z / l)};
  }

  static void recolor(ModelDefinition q, short[] a, short[] b, short[] c, short[] e) {
    if (a != null && b != null) {
      short[] src = q.faceColors.clone();
      for (int f = 0; f < src.length; f++)
        for (int i = 0; i < a.length; i++) if (src[f] == a[i]) q.faceColors[f] = b[i];
    }
    if (c != null && e != null && q.faceTextures != null) {
      short[] src = q.faceTextures.clone();
      for (int f = 0; f < src.length; f++)
        for (int i = 0; i < c.length; i++) if (src[f] == c[i]) q.faceTextures[f] = e[i];
    }
  }
}
