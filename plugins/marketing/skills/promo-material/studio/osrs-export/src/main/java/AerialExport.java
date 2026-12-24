import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.IntStream;
import javax.imageio.ImageIO;

/**
 * Draws a block of map squares from straight above, with sunlight and cast shadows, for shots that
 * fly over the whole world. Red, green and blue are the picture and alpha is land.
 */
class AerialExport {
  private static final int SQUARE = 64, FINE = 8, COARSE = 4, STRIDE = 28;
  private static final Set<String> WATER =
      Set.of("t1", "t24", "t25", "t130", "t131", "t132", "t133");
  private static final double[] SUN = unit(-0.62, 0.62, -0.48);
  private static final float NOTHING = -1000;

  static void aerial(String name, int fromX, int fromY, int toX, int toY) throws Exception {
    int across = toX - fromX + 1, down = toY - fromY + 1, tile = SQUARE * COARSE;
    int width = across * tile, height = down * tile, squares = 0;
    float[] color = new float[width * height * 3], high = new float[width * height];
    boolean[] land = new boolean[width * height];
    MapExport.Seen seen = new MapExport.Seen();
    Map<String, int[]> averages = new HashMap<>();
    for (int x = fromX; x <= toX; x++) {
      int column = x;
      seen.r.keySet().removeIf(id -> (id >> 8) < column - 1);
      for (int y = fromY; y <= toY; y++) {
        if (seen.at(x * SQUARE, y * SQUARE) == null) {
          openSea(averages, color, width, (x - fromX) * tile, (toY - y) * tile, tile);
          continue;
        }
        Map<String, MapExport.Bucket> buckets = new TreeMap<>();
        int half = SQUARE / 2;
        MapExport.build(seen, buckets, x * SQUARE + half, y * SQUARE + half, half);
        draw(buckets, averages, color, high, land, width, (x - fromX) * tile, (toY - y) * tile);
        squares++;
      }
      GameCache.usedTextures.clear();
      System.out.println("column " + x + " of " + toX);
    }
    fillHoles(color, width, height);
    boolean[] shade = shadows(high, land, width, height);
    write(name, color, high, land, shade, width, height);
    Files.writeString(
        GameCache.out.resolve(name + ".json"),
        "{\"x\":%d,\"y\":%d,\"across\":%d,\"down\":%d,\"pixels\":%d}"
            .formatted(fromX * SQUARE, fromY * SQUARE, across, down, COARSE));
    System.out.println(name + " map squares " + squares);
  }

  private static double[] unit(double x, double y, double z) {
    double length = Math.sqrt(x * x + y * y + z * z);
    return new double[] {x / length, y / length, z / length};
  }

  private static int[] average(Map<String, int[]> known, String key) throws Exception {
    int[] found = known.get(key);
    if (found != null) return found;
    BufferedImage picture = TextureExport.picture(Integer.parseInt(key.substring(1)));
    long red = 0, green = 0, blue = 0, count = 0;
    for (int i = 0; picture != null && i < picture.getWidth() * picture.getHeight(); i++) {
      int rgb = picture.getRGB(i % picture.getWidth(), i / picture.getWidth());
      if (rgb >>> 24 < 128) continue;
      red += rgb >> 16 & 255;
      green += rgb >> 8 & 255;
      blue += rgb & 255;
      count++;
    }
    long n = Math.max(1, count);
    found = new int[] {(int) (red / n), (int) (green / n), (int) (blue / n)};
    known.put(key, found);
    return found;
  }

  /** The game has no map square for most of the open sea. */
  private static void openSea(
      Map<String, int[]> averages, float[] color, int width, int left, int top, int size)
      throws Exception {
    int[] water = average(averages, "t1");
    float light = (float) (0.42 + 0.78 * SUN[1]);
    for (int y = top; y < top + size; y++)
      for (int x = left; x < left + size; x++)
        for (int c = 0; c < 3; c++) color[(y * width + x) * 3 + c] = water[c] * light;
  }

  private static void draw(
      Map<String, MapExport.Bucket> buckets,
      Map<String, int[]> averages,
      float[] color,
      float[] high,
      boolean[] land,
      int width,
      int left,
      int top)
      throws Exception {
    int size = SQUARE * FINE;
    float[] depth = new float[size * size];
    int[] picture = new int[size * size];
    boolean[] solid = new boolean[size * size];
    java.util.Arrays.fill(depth, NOTHING);
    for (var entry : buckets.entrySet()) {
      String key = entry.getKey();
      if (key.equals("a")) continue;
      boolean water = WATER.contains(key);
      int[] flat = key.charAt(0) == 't' ? average(averages, key) : null;
      ByteBuffer data =
          ByteBuffer.wrap(entry.getValue().p.toByteArray()).order(ByteOrder.LITTLE_ENDIAN);
      for (int i = 0; i + 3 * STRIDE <= data.capacity(); i += 3 * STRIDE) {
        double[][] p = new double[3][];
        for (int k = 0; k < 3; k++) {
          int o = i + k * STRIDE;
          int r = flat != null ? flat[0] : data.get(o + 16) & 255,
              g = flat != null ? flat[1] : data.get(o + 17) & 255,
              b = flat != null ? flat[2] : data.get(o + 18) & 255;
          double nx = data.get(o + 12) / 127.0,
              ny = data.get(o + 13) / 127.0,
              nz = data.get(o + 14) / 127.0;
          if (ny < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          double light = 0.42 + 0.78 * Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]);
          p[k] =
              new double[] {
                (data.getFloat(o) + SQUARE / 2.0) * FINE,
                (data.getFloat(o + 8) + SQUARE / 2.0) * FINE,
                data.getFloat(o + 4),
                r * light,
                g * light,
                b * light
              };
        }
        triangle(p, !water, size, depth, picture, solid);
      }
    }
    int step = FINE / COARSE, small = size / step;
    for (int y = 0; y < small; y++)
      for (int x = 0; x < small; x++) {
        int to = (top + y) * width + left + x, wet = 0, seen = 0;
        float tallest = NOTHING;
        for (int k = 0; k < step * step; k++) {
          int from = (y * step + k / step) * size + x * step + k % step;
          if (depth[from] == NOTHING) continue;
          seen++;
          if (!solid[from]) wet++;
          tallest = Math.max(tallest, depth[from]);
          for (int c = 0; c < 3; c++) color[to * 3 + c] += picture[from] >> 16 - c * 8 & 255;
        }
        for (int c = 0; c < 3 && seen > 0; c++) color[to * 3 + c] /= seen;
        high[to] = seen == 0 ? 0 : tallest;
        land[to] = seen > 0 && wet * 2 < seen;
      }
  }

  private static void triangle(
      double[][] p, boolean ground, int size, float[] depth, int[] picture, boolean[] solid) {
    double[] a = p[0], b = p[1], c = p[2];
    double area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9) return;
    int x0 = (int) Math.max(0, Math.floor(Math.min(a[0], Math.min(b[0], c[0]))));
    int x1 = (int) Math.min(size - 1, Math.ceil(Math.max(a[0], Math.max(b[0], c[0]))));
    int y0 = (int) Math.max(0, Math.floor(Math.min(a[1], Math.min(b[1], c[1]))));
    int y1 = (int) Math.min(size - 1, Math.ceil(Math.max(a[1], Math.max(b[1], c[1]))));
    for (int y = y0; y <= y1; y++)
      for (int x = x0; x <= x1; x++) {
        double px = x + 0.5, py = y + 0.5;
        double v = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area;
        double w = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area;
        double u = 1 - v - w;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        float h = (float) (u * a[2] + v * b[2] + w * c[2]);
        int at = y * size + x;
        if (h <= depth[at]) continue;
        depth[at] = h;
        solid[at] = ground;
        int rgb = 0;
        for (int k = 3; k < 6; k++)
          rgb = rgb << 8 | (int) Math.min(255, u * a[k] + v * b[k] + w * c[k]);
        picture[at] = rgb;
      }
  }

  /** The map is black where nothing is drawn, such as under a roof. Blends in the nearest colours. */
  private static void fillHoles(float[] color, int width, int height) {
    float[] source = color.clone();
    int[][] ways = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
    IntStream.range(0, height)
        .parallel()
        .forEach(
            y -> {
              for (int x = 0; x < width; x++) {
                if (!isHole(source, y * width + x)) continue;
                double total = 0;
                double[] sum = new double[3];
                for (int[] way : ways)
                  for (int step = 1; step < 160; step++) {
                    int sx = x + way[0] * step, sy = y + way[1] * step;
                    if (sx < 0 || sy < 0 || sx >= width || sy >= height) break;
                    int from = sy * width + sx;
                    if (isHole(source, from)) continue;
                    for (int c = 0; c < 3; c++) sum[c] += source[from * 3 + c] / step;
                    total += 1.0 / step;
                    break;
                  }
                for (int c = 0; c < 3 && total > 0; c++)
                  color[(y * width + x) * 3 + c] = (float) (sum[c] / total);
              }
            });
  }

  private static boolean isHole(float[] color, int at) {
    return color[at * 3] + color[at * 3 + 1] + color[at * 3 + 2] < 9;
  }

  private static boolean[] shadows(float[] high, boolean[] land, int width, int height) {
    boolean[] shade = new boolean[width * height];
    double flat = Math.hypot(SUN[0], SUN[2]),
        dx = SUN[0] / flat,
        dz = SUN[2] / flat,
        rise = SUN[1] / flat / COARSE;
    IntStream.range(0, height)
        .parallel()
        .forEach(
            y -> {
              for (int x = 0; x < width; x++) {
                float from = high[y * width + x] + 0.25f;
                for (int step = 1; step < 60; step++) {
                  int sx = (int) Math.round(x + dx * step), sy = (int) Math.round(y + dz * step);
                  if (sx < 0 || sy < 0 || sx >= width || sy >= height) break;
                  if (high[sy * width + sx] > from + rise * step) {
                    shade[y * width + x] = true;
                    break;
                  }
                }
              }
            });
    return shade;
  }

  private static void write(
      String name,
      float[] color,
      float[] high,
      boolean[] land,
      boolean[] shade,
      int width,
      int height)
      throws Exception {
    BufferedImage picture = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
    BufferedImage mask = new BufferedImage(width / 2, height / 2, BufferedImage.TYPE_BYTE_GRAY);
    for (int i = 0; i < width * height; i++) {
      int rgb = 0;
      double dark = shade[i] ? 0.55 : 1;
      for (int c = 0; c < 3; c++) rgb = rgb << 8 | (int) Math.min(255, color[i * 3 + c] * dark);
      picture.setRGB(i % width, i / width, rgb);
    }
    // Heights are kept every other pixel, as the tallest thing there, in quarter tiles from -8.
    int wide = width / 2, tall = height / 2;
    ByteBuffer heights = ByteBuffer.allocate(wide * tall);
    for (int y = 0; y < tall; y++)
      for (int x = 0; x < wide; x++) {
        float top = NOTHING;
        int ground = 0;
        for (int k = 0; k < 4; k++) {
          int at = (y * 2 + k / 2) * width + x * 2 + k % 2;
          top = Math.max(top, high[at]);
          if (land[at]) ground++;
        }
        heights.put((byte) Math.max(0, Math.min(255, Math.round((top + 8) * 4))));
        mask.getRaster().setSample(x, y, 0, ground * 255 / 4);
      }
    ImageIO.write(picture, "png", new File(GameCache.out.toFile(), name + ".png"));
    ImageIO.write(mask, "png", new File(GameCache.out.toFile(), name + "-land.png"));
    Files.write(GameCache.out.resolve(name + ".height"), heights.array());
  }
}
