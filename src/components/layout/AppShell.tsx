import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Users,
  FileText,
  Receipt,
  FolderKanban,
  Package,
  ShoppingCart,
  Calendar,
  UserCheck,
  TrendingUp,
  Sparkles,
  Settings,
  Search,
  Plus,
  Bell,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Building2,
  Check,
  FilePlus2,
  UserPlus,
  Wallet,
  ListTodo,
  ChevronsUpDown,
} from 'lucide-react';
import type { ForgeWorkspaceState, NavModule } from '../../types/forge';
import { translations } from '../../i18n/translations';
import { IMG_AVATAR_DIRECTOR } from '../../data/seedData';
import { ForgeLogo, SafeImage } from '../ui/ForgePrimitives';
import { useAuth } from '../../contexts/AuthContext';
import { ROLE_LABELS } from '../../services/permissions';

export type QuickCreateAction = 'client' | 'estimate' | 'invoice' | 'project' | 'expense' | 'task';

interface AppShellProps {
  state: ForgeWorkspaceState;
  activeModule: NavModule;
  onNavigate: (module: NavModule) => void;
  onQuickCreate: (action: QuickCreateAction) => void;
  onSwitchCompany: (companyId: string) => void;
  onMarkNotificationsRead: () => void;
  onSearchSelect: (module: NavModule, id?: string) => void;
  children: React.ReactNode;
}

const NAV_GROUPS: Array<{
  title: { es: string; en: string };
  items: Array<{ id: NavModule; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: { es: 'Gestión', en: 'Workspace' },
    items: [
      { id: 'overview', icon: LayoutDashboard },
      { id: 'clients', icon: Users },
      { id: 'estimates', icon: FileText },
      { id: 'invoices', icon: Receipt },
      { id: 'projects', icon: FolderKanban },
    ],
  },
  {
    title: { es: 'Operaciones', en: 'Operations' },
    items: [
      { id: 'materials', icon: Package },
      { id: 'purchases', icon: ShoppingCart },
      { id: 'schedule', icon: Calendar },
      { id: 'team', icon: UserCheck },
      { id: 'finance', icon: TrendingUp },
    ],
  },
  {
    title: { es: 'Inteligencia', en: 'System' },
    items: [
      { id: 'ai', icon: Sparkles },
      { id: 'settings', icon: Settings },
    ],
  },
];

export function AppShell({
  state,
  activeModule,
  onNavigate,
  onQuickCreate,
  onSwitchCompany,
  onMarkNotificationsRead,
  onSearchSelect,
  children,
}: AppShellProps) {
  const t = translations[state.language];
  const auth = useAuth();
  const displayUserName = auth.user
    ? auth.profile?.fullName || auth.user.email || 'Usuario'
    : 'Carlos Mendoza';
  const displayUserSubtitle = auth.user
    ? auth.activeRole
      ? `${ROLE_LABELS[auth.activeRole]} · Supabase`
      : 'Sesión verificada'
    : 'Director de Operaciones';
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [companyOpen, setCompanyOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const quickRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const companyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false);
      if (quickRef.current && !quickRef.current.contains(target)) setQuickOpen(false);
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
      if (companyRef.current && !companyRef.current.contains(target)) setCompanyOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const activeCompany = state.companies.find((c) => c.id === state.activeCompanyId) ?? state.companies[0];
  const unreadCount = state.notifications.filter((n) => !n.read).length;

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ id: string; label: string; meta: string; module: NavModule }> = [];

    for (const c of state.clients) {
      if (c.name.toLowerCase().includes(q) || c.taxId.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)) {
        results.push({ id: c.id, label: c.name, meta: `Cliente · ${c.taxId}`, module: 'clients' });
      }
    }
    for (const p of state.projects) {
      if (p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) {
        results.push({ id: p.id, label: p.name, meta: `Proyecto · ${p.code}`, module: 'projects' });
      }
    }
    for (const e of state.estimates) {
      if (e.number.toLowerCase().includes(q) || e.title.toLowerCase().includes(q)) {
        results.push({ id: e.id, label: `${e.number} — ${e.title}`, meta: 'Presupuesto', module: 'estimates' });
      }
    }
    for (const inv of state.invoices) {
      if (inv.number.toLowerCase().includes(q)) {
        results.push({ id: inv.id, label: inv.number, meta: 'Factura', module: 'invoices' });
      }
    }
    for (const m of state.materials) {
      if (m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q)) {
        results.push({ id: m.id, label: m.name, meta: `Material · ${m.sku}`, module: 'materials' });
      }
    }
    return results.slice(0, 8);
  }, [searchQuery, state]);

  const handleNavClick = (mod: NavModule) => {
    onNavigate(mod);
    setMobileOpen(false);
  };

  const quickItems: Array<{ id: QuickCreateAction; label: string; hint: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'client', label: t.quickCreateMenu.client, hint: 'CRM', icon: UserPlus },
    { id: 'estimate', label: t.quickCreateMenu.estimate, hint: 'Partidas', icon: FilePlus2 },
    { id: 'invoice', label: t.quickCreateMenu.invoice, hint: 'Cobro', icon: Receipt },
    { id: 'project', label: t.quickCreateMenu.project, hint: 'Obra', icon: FolderKanban },
    { id: 'expense', label: t.quickCreateMenu.expense, hint: 'Caja', icon: Wallet },
    { id: 'task', label: t.quickCreateMenu.task, hint: 'Agenda', icon: ListTodo },
  ];

  const renderSidebarContent = (isMobile = false) => {
    const isCollapsed = collapsed && !isMobile;
    return (
      <div className="flex flex-col h-full bg-[#101113] text-[#E5E7EB] border-r border-[#1F2229]">
        {/* Brand Header */}
        <div
          className={`h-14 flex items-center ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          } border-b border-[#1D2027] shrink-0`}
        >
          <button
            type="button"
            onClick={() => handleNavClick('overview')}
            className="focus-visible:outline-none cursor-pointer"
            aria-label="FORGE Inicio"
          >
            <ForgeLogo collapsed={isCollapsed} theme="dark" />
          </button>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Cerrar menú"
              className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#1D2027]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          {!isMobile && !isCollapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Contraer barra lateral"
              className="p-1.5 rounded-md text-[#6B7280] hover:text-white hover:bg-[#1D2027] cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav
          className="flex-1 overflow-y-auto sidebar-scroll py-4 px-2.5 space-y-5"
          aria-label="Navegación principal"
        >
          {NAV_GROUPS.map((group, gi) => (
            <div key={gi} className={gi > 0 ? 'pt-3 border-t border-[#1C1F26]' : ''}>
              {!isCollapsed && (
                <div className="px-2.5 mb-2 text-[11px] font-medium text-[#6B7280]">
                  {group.title[state.language]}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      title={isCollapsed ? t.nav[item.id] : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`group relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#1D2027] text-white'
                          : 'text-[#9CA3AF] hover:bg-[#171A20] hover:text-[#F3F4F6]'
                      } ${isCollapsed ? 'justify-center' : ''}`}
                    >
                      {active && !isCollapsed && (
                        <span
                          className="w-[3px] h-4 rounded-r-full bg-[#F28C28] absolute left-0 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                      )}
                      <Icon
                        className={`w-[16px] h-[16px] shrink-0 ${
                          active ? 'text-[#F28C28]' : 'text-[#6B7280] group-hover:text-[#D1D5DB]'
                        }`}
                      />
                      {!isCollapsed && (
                        <span className="truncate">{t.nav[item.id]}</span>
                      )}
                      {isCollapsed && (
                        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-full ml-3 px-2.5 py-1 rounded-md bg-[#17191C] text-white text-xs font-medium border border-[#2C3039] shadow-lg whitespace-nowrap z-50">
                          {t.nav[item.id]}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Dock: Expand toggle (when collapsed) + Active Company + Profile */}
        <div className="p-2.5 border-t border-[#1D2027] space-y-2 shrink-0 bg-[#0D0E10]">
          {!isMobile && isCollapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Expandir barra lateral"
              title="Expandir menú"
              className="w-full flex items-center justify-center p-2 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#1D2027] cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}

          {/* Company indicator inside sidebar dock */}
          {!isCollapsed && (
            <div className="relative" ref={companyRef}>
              <button
                type="button"
                onClick={() => setCompanyOpen((v) => !v)}
                aria-label="Selector de empresa"
                aria-expanded={companyOpen}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#16181D] border border-[#23262E] hover:border-[#343946] text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="w-3.5 h-3.5 text-[#F28C28] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-white truncate">
                      {activeCompany.name}
                    </div>
                    <div className="text-[10px] text-[#8A9099] truncate">
                      {activeCompany.branchLabel}
                    </div>
                  </div>
                </div>
                <ChevronsUpDown className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
              </button>

              {companyOpen && (
                <div className="absolute bottom-full left-0 right-0 mb-2 bg-[#17191C] border border-[#2B2F38] rounded-xl shadow-2xl p-1.5 z-50 forge-modal-enter">
                  {state.companies.map((c) => {
                    const selected = c.id === activeCompany.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onSwitchCompany(c.id);
                          setCompanyOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#23262E] flex items-start justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-white truncate">{c.name}</div>
                          <div className="text-[10px] text-[#8A9099]">{c.branchLabel} · {c.taxId}</div>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-[#F28C28] shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* User Profile */}
          <button
            type="button"
            onClick={() => handleNavClick('settings')}
            aria-label={`Perfil de ${displayUserName}`}
            className={`w-full flex items-center gap-2.5 p-2 rounded-lg hover:bg-[#171A20] text-left cursor-pointer ${
              isCollapsed ? 'justify-center' : ''
            }`}
          >
            <SafeImage
              src={IMG_AVATAR_DIRECTOR}
              alt={displayUserName}
              className="w-7 h-7 rounded-full object-cover object-top ring-1 ring-[#2E323C] shrink-0"
            />
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-white truncate">{displayUserName}</div>
                <div className="text-[10px] text-[#8A9099] truncate">{displayUserSubtitle}</div>
              </div>
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-[#17191C]">
      {/* Desktop Obsidian Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen no-print transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[68px]' : 'w-[244px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#101113]/60 backdrop-blur-[2px] forge-backdrop-enter"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-[264px] max-w-[84vw] h-full z-10">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Crisp Minimal Top Bar */}
        <header className="h-14 sticky top-0 z-30 bg-white/92 backdrop-blur-md border-b border-[#E6E8EC] px-4 lg:px-7 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menú"
              className="lg:hidden p-2 -ml-1 rounded-lg text-[#4B5563] hover:bg-[#EEF0F3] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Breadcrumb context */}
            <div className="hidden md:flex items-center gap-2 text-xs text-[#8A9099] whitespace-nowrap shrink-0 pr-2 border-r border-[#E6E8EC]">
              <span className="font-medium text-[#17191C]">{t.nav[activeModule]}</span>
            </div>

            {/* Global Search */}
            <div className="relative flex-1 max-w-md" ref={searchRef}>
              <Search className="w-3.5 h-3.5 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Buscar..."
                aria-label="Buscador global"
                className="w-full pl-8.5 pr-3 py-1.5 text-[13px] bg-[#F7F8FA] border border-[#E6E8EC] rounded-lg text-[#17191C] placeholder:text-[#8A9099] focus:outline-none focus:bg-white focus:border-[#17191C] sm:placeholder:text-transparent"
              />
              {!searchQuery && (
                <span className="hidden sm:block pointer-events-none absolute left-8.5 top-1/2 -translate-y-1/2 text-[13px] text-[#8A9099] truncate right-3">
                  {t.common.searchPlaceholder}
                </span>
              )}
              {searchOpen && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-[#E6E8EC] rounded-xl shadow-xl overflow-hidden z-40 forge-modal-enter">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-[#6B7280]">{t.common.noResults}</div>
                  ) : (
                    <ul className="divide-y divide-[#F0F2F5]">
                      {searchResults.map((res) => (
                        <li key={`${res.module}-${res.id}`}>
                          <button
                            type="button"
                            onClick={() => {
                              onSearchSelect(res.module, res.id);
                              setSearchOpen(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-[#F7F8FA] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-xs font-medium text-[#17191C] truncate">{res.label}</span>
                            <span className="text-[11px] text-[#8A9099] whitespace-nowrap shrink-0">{res.meta}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Company badge (compact on desktop header when sidebar collapsed) */}
            {collapsed && (
              <div className="hidden lg:flex items-center gap-1.5 text-xs text-[#6B7280] pr-2 border-r border-[#E6E8EC] whitespace-nowrap">
                <ChevronDown className="w-3 h-3 text-[#8A9099] -rotate-90" />
                <span>{activeCompany.name}</span>
              </div>
            )}

            {/* Notifications */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notificaciones"
                aria-expanded={notifOpen}
                className="relative p-2 rounded-lg text-[#4B5563] hover:text-[#17191C] hover:bg-[#EEF0F3] shrink-0 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#F28C28]" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white border border-[#E6E8EC] rounded-xl shadow-xl overflow-hidden z-40 forge-modal-enter">
                  <div className="px-4 py-2.5 border-b border-[#EEF0F3] flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#17191C]">Notificaciones</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={onMarkNotificationsRead}
                        className="text-[11px] font-medium text-[#F28C28] hover:underline cursor-pointer"
                      >
                        Marcar leídas
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0F2F5] max-h-80 overflow-y-auto">
                    {state.notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onNavigate(n.module);
                          setNotifOpen(false);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-[#F7F8FA] cursor-pointer ${
                          n.read ? 'opacity-65' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-medium text-[#17191C]">{n.title}</span>
                          <span className="text-[11px] text-[#8A9099] whitespace-nowrap shrink-0">{n.time}</span>
                        </div>
                        <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">{n.detail}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Create — Primary Action */}
            <div className="relative" ref={quickRef}>
              <button
                type="button"
                onClick={() => setQuickOpen((v) => !v)}
                aria-expanded={quickOpen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#17191C] rounded-lg hover:bg-[#26292F] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#F28C28]" />
                <span>{t.common.quickCreate}</span>
              </button>
              {quickOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-[#E6E8EC] rounded-xl shadow-xl p-1.5 z-40 forge-modal-enter">
                  {quickItems.map((qi) => {
                    const Icon = qi.icon;
                    return (
                      <button
                        key={qi.id}
                        type="button"
                        onClick={() => {
                          setQuickOpen(false);
                          onQuickCreate(qi.id);
                        }}
                        className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] hover:text-[#17191C] whitespace-nowrap cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Icon className="w-3.5 h-3.5 text-[#6B7280]" />
                          {qi.label}
                        </span>
                        <span className="text-[10px] text-[#8A9099]">{qi.hint}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content with crisp entrance transition per module */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <div key={activeModule} className="forge-view-enter">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
