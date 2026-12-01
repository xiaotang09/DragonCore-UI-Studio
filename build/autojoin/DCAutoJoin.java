package dcstudio.autojoin;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.common.event.FMLInitializationEvent;
import net.minecraftforge.fml.common.eventhandler.SubscribeEvent;
import net.minecraftforge.fml.common.gameevent.TickEvent;

/**
 * DragonCore UI Studio AutoJoin
 * 只在本地测试时使用：启动后等主菜单出现，自动连接 -Ddc.autoconnect=host:port。
 * 生产环境的 Minecraft 方法名是 SRG（func_xxx），这里全部按类型/签名反射查找，
 * 不依赖 MCP 方法名；连不上就放弃，不影响正常手动进服。
 */
@Mod(modid = "dcstudio_autojoin", name = "DragonCore UI Studio AutoJoin", version = "1.0", acceptableRemoteVersions = "*")
public class DCAutoJoin {
    private static final String MC = "net.minecraft.client.Minecraft";
    private static final String GUI_SCREEN = "net.minecraft.client.gui.GuiScreen";
    private static final String MAIN_MENU = "net.minecraft.client.gui.GuiMainMenu";
    private static final String CONNECTING = "net.minecraft.client.multiplayer.GuiConnecting";

    private static boolean done = false;
    private static int ticks = 0;

    @Mod.EventHandler
    public void init(FMLInitializationEvent event) {
        MinecraftForge.EVENT_BUS.register(this);
    }

    @SubscribeEvent
    public void onClientTick(TickEvent.ClientTickEvent event) {
        if (event.phase != TickEvent.Phase.END || done) return;
        ticks++;
        if (ticks < 40) return;
        String target = System.getProperty("dc.autoconnect", "");
        if (target.isEmpty()) {
            done = true;
            return;
        }
        int split = target.lastIndexOf(':');
        if (split <= 0) {
            done = true;
            return;
        }
        String host = target.substring(0, split).trim();
        int port;
        try {
            port = Integer.parseInt(target.substring(split + 1).trim());
        } catch (Exception e) {
            done = true;
            return;
        }
        if (host.isEmpty() || port <= 0 || port > 65535) {
            done = true;
            return;
        }
        try {
            Class<?> mcClass = Class.forName(MC);
            Object mc = staticInstance(mcClass);
            if (mc == null) return;
            Object screen = screenOf(mcClass, mc);
            if (screen == null || !MAIN_MENU.equals(screen.getClass().getName())) return;

            Constructor<?> ctor = connectingCtor();
            if (ctor == null) {
                done = true;
                System.out.println("[DCAutoJoin] GuiConnecting(String,int) 构造器未找到");
                return;
            }
            // GuiConnecting 构造时就会开始连接并切换界面
            ctor.newInstance(screen, mc, host, port);
            done = true;
            System.out.println("[DCAutoJoin] connecting to " + host + ":" + port);
        } catch (Throwable t) {
            done = true;
            System.out.println("[DCAutoJoin] failed: " + t);
        }
    }

    private static Object staticInstance(Class<?> mcClass) throws Exception {
        for (Method m : mcClass.getMethods()) {
            if (Modifier.isStatic(m.getModifiers()) && m.getParameterTypes().length == 0
                && mcClass.equals(m.getReturnType())) {
                return m.invoke(null);
            }
        }
        return null;
    }

    private static Object screenOf(Class<?> mcClass, Object mc) throws Exception {
        for (Field f : mcClass.getFields()) {
            if (GUI_SCREEN.equals(f.getType().getName())) return f.get(mc);
        }
        return null;
    }

    private static Constructor<?> connectingCtor() throws Exception {
        Class<?> cls = Class.forName(CONNECTING);
        for (Constructor<?> c : cls.getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 4 && GUI_SCREEN.equals(p[0].getName())
                && MC.equals(p[1].getName()) && p[2] == String.class && p[3] == int.class) {
                return c;
            }
        }
        return null;
    }
}
