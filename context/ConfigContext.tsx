import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { RestaurantConfig, ThemeConfig, UploadedAppFile } from '../types';
import { bolinaConfig, getActiveConfig } from '../config/restaurant';
import api from '../services/api';
import {
    normalizePublicOrigin,
    parseRestaurantRouteFromLocation,
    resolveAppPublicOrigin,
} from '../utils/qrUrls';

interface ConfigContextType {
    config: RestaurantConfig;
    isFactoryMode: boolean;
    showMasterPanelButton: boolean;
    availableApps: RestaurantConfig[];
    loadApp: (id: string) => void;
    updateAppConfig: (updates: Partial<RestaurantConfig>) => Promise<void>;
    updateAppById: (id: string, updates: Partial<RestaurantConfig>) => Promise<void>;
    createApp: (name: string, prompt: string, files: UploadedAppFile[], theme: ThemeConfig, logoUrl?: string) => Promise<void>;
    deleteApp: (id: string) => void;
    enterFactory: () => void;
    exitFactory: () => void;
}

const ConfigContext = createContext<ConfigContextType | undefined>(undefined);
const APPS_STORAGE_KEY = 'global_apps_registry';
const CURRENT_APP_KEY = 'current_active_app_id';

export const ConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const initialRoute = parseRestaurantRouteFromLocation();
    const isMasterAdmin = initialRoute.isMasterAdmin;
    const [isInitializing, setIsInitializing] = useState(true);
    const [notFoundAppId, setNotFoundAppId] = useState<string | null>(null);

    const [config, setConfigState] = useState<RestaurantConfig>(() => {
        const init = getActiveConfig();
        api.setApiAppId(initialRoute.appId || init.id);
        return init;
    });
    const [isFactoryMode, setIsFactoryMode] = useState(isMasterAdmin);
    const [showMasterPanelButton, setShowMasterPanelButton] = useState(isMasterAdmin);
    const [availableApps, setAvailableApps] = useState<RestaurantConfig[]>([bolinaConfig]);

    useEffect(() => {
        const loadRegistry = async () => {
            const currentRoute = parseRestaurantRouteFromLocation();
            try {
                let fbApps = await api.getApps();
                if (fbApps.length === 0) {
                    fbApps = [bolinaConfig];
                }

                const savedApps = localStorage.getItem(APPS_STORAGE_KEY);
                let apps = [...fbApps];

                if (savedApps) {
                    const parsed = JSON.parse(savedApps);
                    const others = Array.isArray(parsed)
                        ? parsed.filter((a: any) => a.id !== bolinaConfig.id && !fbApps.some(fba => fba.id === a.id))
                        : [];
                    for (const a of others) {
                        await api.saveApp(a, true);
                        apps.push(a);
                    }
                    localStorage.removeItem(APPS_STORAGE_KEY);
                }

                if (!apps.some(a => a.id === bolinaConfig.id)) {
                    apps.unshift(bolinaConfig);
                }

                if (!currentRoute.isMasterAdmin) {
                    const appIdParam = currentRoute.appId;
                    let targetApp = appIdParam ? apps.find(a => a.id === appIdParam) : undefined;

                    if (appIdParam && !targetApp) {
                        const directApp = await api.getAppById(appIdParam);
                        if (directApp) {
                            targetApp = directApp;
                            apps = [...apps, directApp];
                        }
                    }

                    if (!targetApp && !appIdParam) {
                        const lastAppId = localStorage.getItem(CURRENT_APP_KEY);
                        targetApp = (lastAppId && apps.find(a => a.id === lastAppId)) || bolinaConfig;
                    }

                    setAvailableApps(apps);

                    if (targetApp) {
                        api.setApiAppId(targetApp.id);
                        setConfigState(targetApp);
                        setNotFoundAppId(null);
                    } else if (appIdParam) {
                        setNotFoundAppId(appIdParam);
                    }
                    setShowMasterPanelButton(false);
                    setIsFactoryMode(false);
                } else {
                    setAvailableApps(apps);
                }
            } catch (e) {
                console.error("Error cargando registro de apps:", e);
                if (!currentRoute.isMasterAdmin && currentRoute.appId) {
                    const directApp = await api.getAppById(currentRoute.appId);
                    if (directApp) {
                        api.setApiAppId(directApp.id);
                        setConfigState(directApp);
                        setAvailableApps([bolinaConfig, directApp]);
                        setNotFoundAppId(null);
                    } else {
                        setNotFoundAppId(currentRoute.appId);
                    }
                    setShowMasterPanelButton(false);
                    setIsFactoryMode(false);
                } else {
                    setAvailableApps([bolinaConfig]);
                }
            } finally {
                setIsInitializing(false);
            }
        };
        loadRegistry();

        const handleRouteChange = async () => {
            const route = parseRestaurantRouteFromLocation();
            setShowMasterPanelButton(route.isMasterAdmin);
            if (route.isMasterAdmin) {
                setNotFoundAppId(null);
                setIsFactoryMode(true);
            } else {
                const targetAppId = route.appId;
                setIsFactoryMode(false);
                if (targetAppId) {
                    let foundLocal: RestaurantConfig | undefined;
                    setAvailableApps(currentApps => {
                        foundLocal = currentApps.find(a => a.id === targetAppId);
                        if (foundLocal) {
                            api.setApiAppId(foundLocal.id);
                            setConfigState(foundLocal);
                            setNotFoundAppId(null);
                        }
                        return currentApps;
                    });
                    if (!foundLocal) {
                        const directApp = await api.getAppById(targetAppId);
                        if (directApp) {
                            api.setApiAppId(directApp.id);
                            setConfigState(directApp);
                            setNotFoundAppId(null);
                            setAvailableApps(prev => (prev.some(a => a.id === directApp.id) ? prev : [...prev, directApp]));
                        }
                    }
                }
            }
        };

        window.addEventListener('hashchange', handleRouteChange);
        window.addEventListener('popstate', handleRouteChange);
        return () => {
            window.removeEventListener('hashchange', handleRouteChange);
            window.removeEventListener('popstate', handleRouteChange);
        };
    }, []);

    const loadApp = (id: string) => {
        try {
            localStorage.setItem(CURRENT_APP_KEY, id);
            const selectedApp = availableApps.find(a => a.id === id) || bolinaConfig;
            api.setApiAppId(selectedApp.id); setConfigState(selectedApp);
            setIsFactoryMode(false);
        } catch (e) {
            console.error("Error cambiando de app:", e);
            alert("Hubo un error al cambiar de aplicación.");
        }
    };

    const createApp = async (name: string, prompt: string, files: UploadedAppFile[], theme: ThemeConfig, logoUrl?: string) => {
        try {
            const timestamp = Date.now();
            const safeName = name.toLowerCase().replace(/[^a-z0-9]/g, '_');
            const newId = `${safeName}_${timestamp}`;

            let newPlatos: any[] = [];
            let newSlogan = '';
            let finalTheme: ThemeConfig = { ...theme };
            let sectionOrder: string[] | undefined = undefined;
            let sectionTranslations: Record<string, Record<string, string>> | undefined = undefined;
            let sectionNotes: Record<string, Record<string, string>> | undefined = undefined;
            let deliveryInfo: RestaurantConfig['deliveryInfo'] = undefined;

            if (prompt || files.length > 0) {
                const aiConfig = await api.generateAppConfig(prompt, files, name);
                newPlatos = aiConfig.initialPlatos;
                newSlogan = aiConfig.slogan;
                if (aiConfig.customColors) {
                    finalTheme = { ...finalTheme, customColors: aiConfig.customColors };
                }
                if (aiConfig.sectionOrder && aiConfig.sectionOrder.length > 0) {
                    sectionOrder = aiConfig.sectionOrder;
                }
                if (aiConfig.sectionTranslations) {
                    sectionTranslations = aiConfig.sectionTranslations;
                }
                if (aiConfig.sectionNotes) {
                    sectionNotes = aiConfig.sectionNotes;
                }
                if (aiConfig.deliveryInfo) {
                    deliveryInfo = aiConfig.deliveryInfo;
                }
            }

            const fixedOrigin = resolveAppPublicOrigin(undefined, availableApps);

            const newApp: RestaurantConfig = {
                id: newId,
                name: name,
                slogan: newSlogan,
                theme: finalTheme,
                adminPassword: '1234',
                publicUrl: fixedOrigin,
                initialPlatos: newPlatos,
                ...(logoUrl ? { logoUrl } : {}),
                ...(sectionOrder ? { sectionOrder } : {}),
                ...(sectionTranslations ? { sectionTranslations } : {}),
                ...(sectionNotes ? { sectionNotes } : {}),
                ...(deliveryInfo ? { deliveryInfo } : {})
            };

            await api.saveApp(newApp, true);
            
            setAvailableApps(prev => [...prev, newApp]);
            
            localStorage.setItem(CURRENT_APP_KEY, newId);
            api.setApiAppId(newId);
            setConfigState(newApp);
            setIsFactoryMode(false);
        } catch (e) {
            console.error("Error creando app:", e);
            throw e;
        }
    };

    const deleteApp = useCallback(async (id: string) => {
        if (id === bolinaConfig.id) {
            alert("No se puede eliminar la aplicación Maestra.");
            return;
        }
        try {
            await api.deleteAppFromDb(id);
            
            localStorage.removeItem(id);
            localStorage.removeItem(`${id}_price`);
            
            setAvailableApps(prev => prev.filter(a => a.id !== id));
            
            const currentActiveId = localStorage.getItem(CURRENT_APP_KEY);
            if (currentActiveId === id) {
                localStorage.setItem(CURRENT_APP_KEY, bolinaConfig.id);
                setConfigState(bolinaConfig);
            }
        } catch (e) {
            console.error("Error eliminando app:", e);
            alert("Error al eliminar la aplicación.");
        }
    }, []);

    
    const updateAppConfig = async (updates: Partial<RestaurantConfig>) => {
        try {
            const sanitizedUpdates: Partial<RestaurantConfig> = { ...updates };
            if (typeof sanitizedUpdates.publicUrl === 'string') {
                const normalized = normalizePublicOrigin(sanitizedUpdates.publicUrl);
                if (normalized) sanitizedUpdates.publicUrl = normalized;
            }
            const updated = { ...config, ...sanitizedUpdates };
            await api.saveApp(updated, false);
            setConfigState(updated);
            setAvailableApps(prev => prev.map(a => a.id === updated.id ? updated : a));
        } catch (e) {
            console.error("Error updating config:", e);
        }
    };

    const updateAppById = async (id: string, updates: Partial<RestaurantConfig>) => {
        try {
            const target = availableApps.find(a => a.id === id);
            if (!target) return;
            const sanitizedUpdates: Partial<RestaurantConfig> = { ...updates };
            if (typeof sanitizedUpdates.publicUrl === 'string') {
                const normalized = normalizePublicOrigin(sanitizedUpdates.publicUrl);
                if (normalized) sanitizedUpdates.publicUrl = normalized;
            }
            const updated = { ...target, ...sanitizedUpdates };
            await api.saveApp(updated, false);
            setAvailableApps(prev => prev.map(a => a.id === id ? updated : a));
            if (config.id === id) {
                setConfigState(updated);
            }
        } catch (e) {
            console.error("Error updating app by id:", e);
            throw e;
        }
    };

    if (isInitializing && !isMasterAdmin) {
        return <div className="min-h-screen bg-slate-900 flex items-center justify-center"><div className="animate-pulse flex flex-col items-center gap-4"><div className="w-12 h-12 border-4 border-slate-700 border-t-white rounded-full animate-spin"></div><p className="text-slate-400 font-medium">Cargando restaurante...</p></div></div>;
    }

    if (notFoundAppId && !isMasterAdmin) {
        return (
            <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
                <div className="max-w-sm w-full bg-slate-900 border border-slate-700 rounded-2xl p-6 text-center space-y-4">
                    <h2 className="text-lg font-bold">No se pudo cargar la carta</h2>
                    <p className="text-sm text-slate-400">
                        Comprueba tu conexión a internet y vuelve a intentarlo.
                    </p>
                    <button
                        onClick={() => window.location.reload()}
                        className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-sm transition-colors"
                    >
                        Reintentar
                    </button>
                </div>
            </div>
        );
    }

    return (
        <ConfigContext.Provider value={{
            config,
            isFactoryMode,
            showMasterPanelButton,
            availableApps,
            loadApp,
            updateAppConfig,
            updateAppById,
            createApp,
            deleteApp,
            enterFactory: () => {
                if (showMasterPanelButton) setIsFactoryMode(true);
            },
            exitFactory: () => setIsFactoryMode(false)
        }}>
            {children}
        </ConfigContext.Provider>
    );
};

export const useConfig = () => {
    const context = useContext(ConfigContext);
    if (!context) throw new Error('useConfig must be used within ConfigProvider');
    return context;
};
