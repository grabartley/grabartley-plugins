import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.runelite.cache.ConfigType;
import net.runelite.cache.IndexType;
import net.runelite.cache.NpcManager;
import net.runelite.cache.definitions.ItemDefinition;
import net.runelite.cache.definitions.KitDefinition;
import net.runelite.cache.definitions.ModelDefinition;
import net.runelite.cache.definitions.NpcDefinition;
import net.runelite.cache.definitions.loaders.ItemLoader;
import net.runelite.cache.definitions.loaders.KitLoader;
import net.runelite.cache.fs.ArchiveFiles;
import net.runelite.cache.fs.Store;

/** Reads a list of jobs and writes the models. See references/osrs.md for the job lines. */
public class Export {
  private static final String HUMAN_HEAD =
      "talk=588,happy=567,shock=571,scared=596,laugh=605,sad=610,angry=614";
  private static final String HUMAN_BODY =
      "run=824,wave=863,yes=855,no=856,think=857,bow=858,angry=859,cry=860,laugh=861,cheer=862,"
          + "dance=866,panic=2105";
  private static NpcManager npcs;

  public static void main(String[] args) throws Exception {
    if (args.length < 3) {
      System.out.println("Usage: <cache folder> <output folder> <job file>");
      System.out.println("       <cache folder> find <part of an NPC's name>");
      return;
    }
    GameCache.store = new Store(new File(args[0]));
    GameCache.store.load();
    if (args[1].equals("find")) {
      find(String.join(" ", Arrays.copyOfRange(args, 2, args.length)));
      return;
    }
    GameCache.out = Path.of(args[1]);
    Files.createDirectories(GameCache.out);
    for (String line : Files.readAllLines(Path.of(args[2]))) {
      if (line.isBlank() || line.startsWith("#")) continue;
      String[] words = line.trim().split("\\s+");
      String fourth = words.length > 3 ? words[3] : null,
          fifth = words.length > 4 ? words[4] : null;
      switch (words[0]) {
        case "map" -> MapExport.map(words[1], number(words[2]), number(fourth), number(fifth));
        case "aerial" ->
            AerialExport.aerial(
                words[1], number(words[2]), number(fourth), number(fifth), number(words[5]));
        case "npc" -> npc(words[1], number(words[2]), fourth, fifth);
        case "player" -> player(words[1], words[2], fourth, fifth);
        case "textures" -> {
          for (String id : words[1].split(",")) GameCache.usedTextures.add(number(id));
        }
        default -> throw new IllegalArgumentException("Unknown job: " + line);
      }
    }
    TextureExport.write();
  }

  private static int number(String word) {
    return Integer.parseInt(word);
  }

  private static NpcManager npcs() throws IOException {
    if (npcs == null) {
      npcs = new NpcManager(GameCache.store);
      npcs.load();
    }
    return npcs;
  }

  private static void find(String text) throws IOException {
    for (NpcDefinition npc : npcs().getNpcs())
      if (npc.getName().toLowerCase(Locale.ROOT).contains(text.toLowerCase(Locale.ROOT)))
        System.out.println(
            npc.getId()
                + "  "
                + npc.getName()
                + (npc.getChatheadModels() == null ? "  (no chat-head)" : ""));
  }

  private static void npc(String name, int id, String body, String head) throws Exception {
    NpcDefinition npc = npcs().get(id);
    if (npc == null) throw new IllegalArgumentException("There is no NPC " + id);
    boolean human = ActorExport.isHuman(npc.getStandingAnimation());
    Map<String, Integer> clips = new LinkedHashMap<>();
    clips.put("stand", npc.getStandingAnimation());
    clips.put("walk", npc.getWalkingAnimation());
    clips.putAll(ActorExport.clips(body == null ? human ? HUMAN_BODY : "-" : body));
    ActorExport.actor(
        name,
        parts(npc, npc.getModels()),
        scale(npc.getWidthScale()),
        scale(npc.getHeightScale()),
        clips);
    if (npc.getChatheadModels() == null) return;
    if (!human && head == null)
      System.out.println(
          name
              + "-head: used the expressions of ordinary people, so check that its face looks"
              + " right");
    ActorExport.actor(
        name + "-head",
        parts(npc, npc.getChatheadModels()),
        1,
        1,
        ActorExport.clips(head == null ? HUMAN_HEAD : head));
  }

  private static double scale(int value) {
    return value / 128.0;
  }

  private static List<ModelDefinition> parts(NpcDefinition npc, int[] ids) throws IOException {
    List<ModelDefinition> parts = new ArrayList<>();
    if (ids == null) return parts;
    for (int id : ids) {
      ModelDefinition part = GameCache.model(id);
      if (part == null) continue;
      GameCache.recolor(
          part,
          npc.getRecolorToFind(),
          npc.getRecolorToReplace(),
          npc.getRetextureToFind(),
          npc.getRetextureToReplace());
      parts.add(part);
    }
    return parts;
  }

  private static void player(String name, String kits, String items, String body) throws Exception {
    List<ModelDefinition> parts = new ArrayList<>(), heads = new ArrayList<>();
    ArchiveFiles kitFiles = GameCache.files(IndexType.CONFIGS, ConfigType.IDENTKIT.getId());
    for (String word : kits.split(",")) {
      KitDefinition kit =
          new KitLoader().load(number(word), kitFiles.findFile(number(word)).getContents());
      for (int id : kit.getModels()) {
        ModelDefinition part = GameCache.model(id);
        GameCache.recolor(part, kit.getRecolorToFind(), kit.getRecolorToReplace(), null, null);
        parts.add(part);
      }
      for (int id : kit.getChatheadModels()) if (id >= 0) heads.add(GameCache.model(id));
    }
    if (items != null && !items.equals("-")) {
      ArchiveFiles itemFiles = GameCache.files(IndexType.CONFIGS, ConfigType.ITEM.getId());
      for (String word : items.split(","))
        parts.addAll(
            worn(
                new ItemLoader()
                    .load(number(word), itemFiles.findFile(number(word)).getContents())));
    }
    ActorExport.actor(
        name,
        parts,
        1,
        1,
        ActorExport.clips(body == null ? "stand=808,walk=819," + HUMAN_BODY : body));
    ActorExport.actor(name + "-head", heads, 1, 1, ActorExport.clips(HUMAN_HEAD));
  }

  private static List<ModelDefinition> worn(ItemDefinition item) throws IOException {
    List<ModelDefinition> parts = new ArrayList<>();
    for (int id : new int[] {item.maleModel0, item.maleModel1, item.maleModel2}) {
      if (id < 0) continue;
      ModelDefinition part = GameCache.model(id);
      GameCache.recolor(
          part, item.colorFind, item.colorReplace, item.textureFind, item.textureReplace);
      for (int v = 0; v < part.vertexCount; v++) part.vertexY[v] += item.maleOffset;
      parts.add(part);
    }
    return parts;
  }
}
