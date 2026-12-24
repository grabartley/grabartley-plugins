import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import javax.imageio.ImageIO;
import net.runelite.cache.IndexType;
import net.runelite.cache.SpriteManager;
import net.runelite.cache.TextureManager;
import net.runelite.cache.definitions.TextureDefinition;
import net.runelite.cache.fs.Archive;
import net.runelite.cache.fs.Container;
import net.runelite.cache.fs.Index;

/** Writes every texture the exported maps and characters use as t(id).png. */
class TextureExport {
  private static final int SIZE = 128;

  private static SpriteManager sprites;
  private static TextureManager textures;

  static void write() throws IOException {
    for (int id : GameCache.usedTextures) {
      BufferedImage image = picture(id);
      if (image != null)
        ImageIO.write(image, "png", GameCache.out.resolve("t" + id + ".png").toFile());
    }
  }

  static BufferedImage picture(int id) throws IOException {
    load();
    TextureDefinition texture = textures.findTexture(id);
    if (texture == null || !texture.method2680(1.0, SIZE, sprites)) {
      System.out.println("texture " + id + " missing");
      return null;
    }
    BufferedImage image = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB);
    for (int i = 0; i < SIZE * SIZE; i++) {
      int pixel = texture.pixels[i];
      // The game treats pure black as see-through.
      image.setRGB(i % SIZE, i / SIZE, (pixel & 0xffffff) == 0 ? 0 : pixel | 0xff000000);
    }
    return image;
  }

  private static void load() throws IOException {
    if (textures != null) return;
    acceptChecksums(IndexType.SPRITES);
    acceptChecksums(IndexType.TEXTURES);
    sprites = new SpriteManager(GameCache.store);
    sprites.load();
    textures = new TextureManager(GameCache.store);
    textures.load();
  }

  // The managers check every archive, so give the index the checksums of the data that is there.
  private static void acceptChecksums(IndexType type) throws IOException {
    Index index = GameCache.store.getIndex(type);
    List<Archive> archives = new ArrayList<>(index.getArchives());
    for (Archive archive : archives) {
      byte[] data = GameCache.store.getStorage().load(type.getNumber(), archive.getArchiveId());
      if (data == null) index.removeArchive(archive);
      else archive.setCrc(Container.decompress(data, null).crc);
    }
  }
}
