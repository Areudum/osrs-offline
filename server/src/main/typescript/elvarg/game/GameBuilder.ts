import { CacheDefinitions } from "./cache/CacheDefinitions";
import { preloadSequences } from "./cache/NpcAnimationScanner";
import { CombatPoisonData } from '../game/task/impl/CombatPoisonEffect'
import { Sailing } from "./content/sailing/Sailing";
import { PlayerPunishment } from "../util/PlayerPunishment";
import { Systems } from "./Systems";
import { RegionManager } from "./collision/RegionManager";
import { GameEngine } from "./GameEngine";
import { ObjectSpawnDefinitionLoader } from "./definition/loader/impl/ObjectSpawnDefinitionLoader";
import { GroundItemSpawnDefinitionLoader } from "./definition/loader/impl/GroundItemSpawnDefinitionLoader";
import { NpcDefinitionLoader } from "./definition/loader/impl/NpcDefinitionLoader";
import { InterfaceLayoutDefinitionLoader } from "./definition/loader/impl/InterfaceLayoutDefinitionLoader";
import { NpcSpawnDefinitionLoader } from "./definition/loader/impl/NpcSpawnDefinitionLoader";
import { ShopDefinitionLoader } from "./definition/loader/impl/ShopDefinitionLoader";
import { NpcInteractionDefinitionLoader } from "./definition/loader/impl/NpcInteractionDefinitionLoader";
import { ShopManager } from "./model/container/shop/ShopManager";
import { PluginManager } from "../plugins/PluginManager";
import { BootTimings } from "../util/BootTimings";

export class GameBuilder {
    public initialize(): void {
        // Setup systems
        BootTimings.time("systems", () => Systems.init());

        // Start immediate tasks..
        BootTimings.time("regions", () => RegionManager.init());

        // Load startup data before the engine begins ticking.
        this.loadStartupData();

        // Start global tasks..

        // Start game engine..
        BootTimings.time("engine", () => new GameEngine().init());

        BootTimings.time("startup hooks", () => PluginManager.emitServerStartup({ timestamp: Date.now() }));
    }

    private loadStartupData(): void {
        const time = BootTimings.time;
        // Archives read during play, decoded now rather than on their first use mid-tick.
        time("sequences", () => preloadSequences());
        time("enums", () => CacheDefinitions.preloadEnums());
        time("poison data", () => CombatPoisonData.init());
        time("punishments", () => PlayerPunishment.init());
        time("npc interactions", () => new NpcInteractionDefinitionLoader().load());
        time("interface layouts", () => new InterfaceLayoutDefinitionLoader().load());
        time("object spawns", () => new ObjectSpawnDefinitionLoader().load());
        time("ground item spawns", () => new GroundItemSpawnDefinitionLoader().load());
        time("npc definitions", () => new NpcDefinitionLoader().load());
        time("npc spawns", () => new NpcSpawnDefinitionLoader().load());
        time("shops", () => new ShopDefinitionLoader().load());
        time("shop manager", () => ShopManager.initialize());
        time("sailing", () => Sailing.initialize());
    }
}
