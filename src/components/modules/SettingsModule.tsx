import React, { useState } from 'react';
import { RotateCcw, Check, Loader2 } from 'lucide-react';
import type { CompanyProfile, ForgeWorkspaceState, Language } from '../../types/forge';
import {
  checkSupabaseConnection,
  getSupabaseConfigStatus,
  type SupabaseConnectionResult,
} from '../../services/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { SaasOrganizationPanel } from '../settings/SaasOrganizationPanel';
import {
  ConfirmDialog,
  inputCls,
  labelCls,
  PageHeader,
  primaryBtnCls,
  secondaryBtnCls,
  SegmentedFilter,
} from '../ui/ForgePrimitives';

interface SettingsModuleProps {
  state: ForgeWorkspaceState;
  onUpdateCompany: (company: CompanyProfile) => void;
  onChangeLanguage: (lang: Language) => void;
  onResetDemo: () => void;
}

export function SettingsModule({
  state,
  onUpdateCompany,
  onChangeLanguage,
  onResetDemo,
}: SettingsModuleProps) {
  const activeCompany =
    state.companies.find((c) => c.id === state.activeCompanyId) ?? state.companies[0];

  const [form, setForm] = useState<CompanyProfile>(activeCompany);
  const [savedBanner, setSavedBanner] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [checkingConn, setCheckingConn] = useState(false);
  const [connResult, setConnResult] = useState<SupabaseConnectionResult | null>(null);
  const supabaseConfig = getSupabaseConfigStatus();
  const auth = useAuth();

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authEmail.trim() || !authPassword) return;
    setAuthBusy(true);
    setAuthFeedback(null);
    const res =
      authMode === 'signin'
        ? await auth.signIn(authEmail, authPassword)
        : await auth.signUp(authEmail, authPassword, authName);
    setAuthFeedback({ ok: res.ok, message: res.message });
    if (res.ok && authMode === 'signin') {
      setAuthPassword('');
    }
    setAuthBusy(false);
  };

  const handleResetPassword = async () => {
    if (!authEmail.trim()) {
      setAuthFeedback({ ok: false, message: 'Introduce tu correo electrónico para recuperar el acceso.' });
      return;
    }
    setAuthBusy(true);
    setAuthFeedback(null);
    const res = await auth.resetPassword(authEmail);
    setAuthFeedback({ ok: res.ok, message: res.message });
    setAuthBusy(false);
  };

  const handleCheckConnection = async () => {
    setCheckingConn(true);
    setConnResult(null);
    const result = await checkSupabaseConnection();
    setConnResult(result);
    setCheckingConn(false);
  };

  React.useEffect(() => {
    setForm(activeCompany);
  }, [activeCompany.id]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCompany(form);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2500);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sistema y preferencias"
        title="Ajustes"
        subtitle="Configuración fiscal de la empresa activa, idioma y arquitectura de datos"
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Company Profile Form */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-[#EEF0F3]">
            <div>
              <h2 className="text-sm font-semibold text-[#17191C]">Datos fiscales y de contacto</h2>
              <p className="text-[11px] text-[#8A9099] mt-0.5">
                Utilizados en presupuestos, facturas y vistas previas imprimibles
              </p>
            </div>
            {savedBanner && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                <Check className="w-3.5 h-3.5" />
                Guardado
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls} htmlFor="set-name">Nombre comercial</label>
              <input id="set-name" className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-legal">Razón social</label>
              <input id="set-legal" className={inputCls} value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-tax">CIF / NIF</label>
              <input id="set-tax" className={`${inputCls} font-mono`} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-vat">IVA por defecto (%)</label>
              <select id="set-vat" className={inputCls} value={form.defaultVat} onChange={(e) => setForm({ ...form, defaultVat: Number(e.target.value) })}>
                <option value={21}>21% (General)</option>
                <option value={10}>10% (Reducido reforma)</option>
                <option value={4}>4% (Superreducido)</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="set-addr">Dirección</label>
              <input id="set-addr" className={inputCls} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-city">CP y Ciudad</label>
              <input id="set-city" className={inputCls} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-email">Correo administración</label>
              <input id="set-email" type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <label className={labelCls} htmlFor="set-phone">Teléfono</label>
              <input id="set-phone" className={`${inputCls} font-mono`} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="set-iban">IBAN para facturas</label>
              <input id="set-iban" className={`${inputCls} font-mono`} value={form.iban} onChange={(e) => setForm({ ...form, iban: e.target.value })} />
            </div>
          </div>

          <div className="pt-2 border-t border-[#EEF0F3] flex justify-end">
            <button type="submit" className={primaryBtnCls}>Guardar configuración</button>
          </div>
        </form>

        {/* Preferences & Demo Storage */}
        <div className="space-y-4">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#17191C]">Idioma de la interfaz</h2>
            <p className="text-xs text-[#6B7280]">
              Diccionario preparado para español e inglés.
            </p>
            <SegmentedFilter
              value={state.language}
              onChange={onChangeLanguage}
              options={[
                { value: 'es', label: 'Español' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#17191C]">Arquitectura preparada</h2>
            <ul className="text-xs text-[#4B5563] space-y-2 leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#17191C] mt-1.5 shrink-0" />
                <span>Persistencia local en navegador (<span className="font-mono text-[11px]">localStorage</span>)</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#17191C] mt-1.5 shrink-0" />
                <span>Preparado para Supabase Auth, PostgreSQL y Storage</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#17191C] mt-1.5 shrink-0" />
                <span>Exportación imprimible / PDF integrada</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#F28C28] mt-1.5 shrink-0" />
                <span>Facturación demo (no homologada VeriFactu)</span>
              </li>
            </ul>

            <div className="pt-3 border-t border-[#EEF0F3] space-y-2.5">
              <div className="text-[11px] text-[#6B7280]">
                Cliente Supabase:{' '}
                <span className="font-medium text-[#17191C]">
                  {supabaseConfig.configured ? supabaseConfig.urlHost : 'Variables no configuradas'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCheckConnection}
                disabled={checkingConn}
                className={secondaryBtnCls}
              >
                {checkingConn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Comprobar conexión
              </button>
              {connResult && (
                <p
                  className={`text-[11px] leading-relaxed ${
                    connResult.ok ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {connResult.message}
                </p>
              )}
            </div>
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#17191C]">Sesión y autenticación</h2>
            {!auth.configured ? (
              <p className="text-xs text-[#6B7280] leading-relaxed">
                Supabase Auth está integrado y listo para activarse al definir{' '}
                <span className="font-mono text-[11px]">VITE_SUPABASE_URL</span> y{' '}
                <span className="font-mono text-[11px]">VITE_SUPABASE_PUBLISHABLE_KEY</span>.
                Mientras tanto sigues operando con el perfil local.
              </p>
            ) : auth.user ? (
              <div className="space-y-3">
                <div className="text-xs text-[#4B5563] space-y-1">
                  <div className="font-medium text-[#17191C]">{auth.user.email}</div>
                  <div className="text-[11px] font-mono text-[#8A9099] truncate">
                    ID: {auth.user.id}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={async () => {
                    setAuthBusy(true);
                    const res = await auth.signOut();
                    setAuthFeedback({ ok: res.ok, message: res.message });
                    setAuthBusy(false);
                  }}
                  className={secondaryBtnCls}
                >
                  Cerrar sesión
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuthSubmit} className="space-y-3">
                <div className="flex items-center gap-3 text-xs border-b border-[#EEF0F3] pb-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setAuthFeedback(null);
                    }}
                    className={`font-medium cursor-pointer ${
                      authMode === 'signin' ? 'text-[#17191C]' : 'text-[#8A9099]'
                    }`}
                  >
                    Iniciar sesión
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setAuthFeedback(null);
                    }}
                    className={`font-medium cursor-pointer ${
                      authMode === 'signup' ? 'text-[#17191C]' : 'text-[#8A9099]'
                    }`}
                  >
                    Crear cuenta
                  </button>
                </div>

                {authMode === 'signup' && (
                  <input
                    type="text"
                    placeholder="Nombre completo"
                    className={inputCls}
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                  />
                )}
                <input
                  type="email"
                  required
                  placeholder="Correo electrónico"
                  className={inputCls}
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Contraseña (mín. 6 caracteres)"
                  className={inputCls}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                />
                <div className="flex items-center justify-between gap-2">
                  <button type="submit" disabled={authBusy} className={primaryBtnCls}>
                    {authMode === 'signin' ? 'Entrar' : 'Registrarme'}
                  </button>
                  {authMode === 'signin' && (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleResetPassword}
                      className="text-[11px] text-[#6B7280] hover:text-[#17191C] cursor-pointer"
                    >
                      Recuperar clave
                    </button>
                  )}
                </div>
              </form>
            )}
            {authFeedback && (
              <p
                className={`text-[11px] leading-relaxed ${
                  authFeedback.ok ? 'text-[#15803D]' : 'text-[#B45309]'
                }`}
              >
                {authFeedback.message}
              </p>
            )}
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#17191C]">Datos de demostración</h2>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Restaura los 18 clientes, 12 presupuestos, 10 facturas, 8 proyectos y 25 materiales originales.
            </p>
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#B91C1C] bg-white border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restaurar datos iniciales
            </button>
          </div>
        </div>
      </div>

      <SaasOrganizationPanel />

      <ConfirmDialog
        open={resetOpen}
        title="Restaurar datos de demostración"
        message="Se perderán todos los cambios guardados en este navegador y se cargarán de nuevo los registros originales de la demo."
        confirmLabel="Restaurar"
        onCancel={() => setResetOpen(false)}
        onConfirm={() => {
          onResetDemo();
          setResetOpen(false);
        }}
      />
    </div>
  );
}
