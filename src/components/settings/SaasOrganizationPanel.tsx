import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Check,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  SaasAuditLog,
  SaasCompanyBillingInfo,
  SaasJoinCodeStatus,
  SaasMembership,
  SaasRoleKey,
} from '../../types/saas';
import { useAuth } from '../../contexts/AuthContext';
import {
  createCompanyWithOwner,
  fetchCompanyBillingInfo,
  fetchJoinCodeStatus,
} from '../../services/companies';
import { updateMyProfile } from '../../services/profiles';
import {
  createEmployeeDraft,
  fetchCompanyMemberships,
  reviewMembershipRequest,
  setMembershipStatus,
  updateMemberRole,
} from '../../services/memberships';
import {
  revokeWorkerJoinCode,
  rotateWorkerJoinCode,
  submitJoinCodeRequest,
} from '../../services/invitations';
import { AUDIT_ACTION_LABELS, fetchCompanyAuditLogs } from '../../services/audit';
import { canActorManageTargetRole, ROLE_LABELS } from '../../services/permissions';
import {
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
  StatusText,
} from '../ui/ForgePrimitives';

const MEMBERSHIP_STATUS_LABELS: Record<SaasMembership['membershipStatus'], string> = {
  pending: 'Pendiente',
  invited: 'Invitado',
  active: 'Activo',
  suspended: 'Suspendido',
  revoked: 'Revocado',
};

export function SaasOrganizationPanel() {
  const auth = useAuth();
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Profile form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');

  // Create company form
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyTaxId, setNewCompanyTaxId] = useState('');
  const [newCompanyCity, setNewCompanyCity] = useState('');
  const [newCompanyBranch, setNewCompanyBranch] = useState('');

  // Join code request (worker flow)
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Active company members, join code rotation & audit logs
  const [members, setMembers] = useState<SaasMembership[]>([]);
  const [auditLogs, setAuditLogs] = useState<SaasAuditLog[]>([]);
  const [billingInfo, setBillingInfo] = useState<SaasCompanyBillingInfo | null>(null);
  const [joinCodeStatus, setJoinCodeStatus] = useState<SaasJoinCodeStatus | null>(null);
  const [generatedJoinCode, setGeneratedJoinCode] = useState<{
    code: string;
    expiresAt: string;
  } | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftEmail, setDraftEmail] = useState('');
  const [draftRole, setDraftRole] = useState<Exclude<SaasRoleKey, 'owner'>>('employee');

  useEffect(() => {
    setFullName(auth.profile?.fullName ?? '');
    setPhone(auth.profile?.phone ?? '');
  }, [auth.profile?.fullName, auth.profile?.phone]);

  const loadCompanyDetails = useCallback(async () => {
    if (!auth.activeCompany?.id || !auth.saasSchemaReady) {
      setMembers([]);
      setAuditLogs([]);
      setBillingInfo(null);
      setJoinCodeStatus(null);
      return;
    }
    const canReadTeam =
      auth.hasPermission('team.read_all') || auth.hasPermission('team.read_assigned');
    const [mRes, aRes, bRes, jRes] = await Promise.all([
      canReadTeam
        ? fetchCompanyMemberships(auth.activeCompany.id)
        : Promise.resolve({ ok: true as const, data: [] as SaasMembership[] }),
      auth.hasPermission('audit.read')
        ? fetchCompanyAuditLogs(auth.activeCompany.id, 20)
        : Promise.resolve({ ok: true as const, data: [] as SaasAuditLog[] }),
      auth.hasPermission('company.billing.read')
        ? fetchCompanyBillingInfo(auth.activeCompany.id)
        : Promise.resolve({ ok: false as const }),
      auth.hasPermission('invitations.manage')
        ? fetchJoinCodeStatus(auth.activeCompany.id)
        : Promise.resolve({ ok: false as const }),
    ]);
    if (mRes.ok) setMembers(mRes.data ?? []);
    if (aRes.ok) setAuditLogs(aRes.data ?? []);
    setBillingInfo(bRes.ok && 'data' in bRes ? bRes.data ?? null : null);
    setJoinCodeStatus(jRes.ok && 'data' in jRes ? jRes.data ?? null : null);
  }, [auth.activeCompany?.id, auth.hasPermission, auth.saasSchemaReady]);

  useEffect(() => {
    void loadCompanyDetails();
  }, [loadCompanyDetails]);

  if (!auth.configured || !auth.user) {
    return null;
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.user) return;
    setBusy(true);
    setFeedback(null);
    const res = await updateMyProfile(auth.user.id, { fullName, phone });
    if (res.ok) {
      setFeedback({ ok: true, message: 'Perfil personal actualizado en Supabase.' });
      await auth.refreshSaasContext();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo actualizar el perfil.' });
    }
    setBusy(false);
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await createCompanyWithOwner({
      name: newCompanyName,
      taxId: newCompanyTaxId,
      city: newCompanyCity,
      branchLabel: newCompanyBranch || 'Sede Central',
    });
    if (res.ok && res.data) {
      setFeedback({
        ok: true,
        message: `Empresa "${res.data.name}" creada con tu usuario como Propietario.`,
      });
      setNewCompanyName('');
      setNewCompanyTaxId('');
      setNewCompanyCity('');
      setNewCompanyBranch('');
      setShowCreateCompany(false);
      await auth.refreshSaasContext();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'Error al crear la empresa.' });
    }
    setBusy(false);
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await submitJoinCodeRequest(joinCodeInput);
    if (res.ok && res.data) {
      setFeedback({ ok: true, message: res.data.message });
      setJoinCodeInput('');
      await auth.refreshSaasContext();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo enviar la solicitud.' });
    }
    setBusy(false);
  };

  const handleRotateCode = async () => {
    if (!auth.activeCompany) return;
    setBusy(true);
    setFeedback(null);
    const res = await rotateWorkerJoinCode(auth.activeCompany.id, 14);
    if (res.ok && res.data) {
      setGeneratedJoinCode({ code: res.data.joinCode, expiresAt: res.data.expiresAt });
      setFeedback({
        ok: true,
        message: 'Código regenerado. Guárdalo ahora: solo se almacena su hash en la base de datos.',
      });
      await auth.refreshSaasContext();
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo generar el código.' });
    }
    setBusy(false);
  };

  const handleRevokeCode = async () => {
    if (!auth.activeCompany) return;
    setBusy(true);
    setFeedback(null);
    const res = await revokeWorkerJoinCode(auth.activeCompany.id);
    if (res.ok) {
      setGeneratedJoinCode(null);
      setFeedback({ ok: true, message: 'Código de incorporación revocado.' });
      await auth.refreshSaasContext();
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo revocar el código.' });
    }
    setBusy(false);
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.activeCompany) return;
    setBusy(true);
    setFeedback(null);
    const res = await createEmployeeDraft({
      companyId: auth.activeCompany.id,
      displayName: draftName,
      email: draftEmail,
      roleKey: draftRole,
    });
    if (res.ok) {
      setDraftName('');
      setDraftEmail('');
      setFeedback({ ok: true, message: 'Ficha de trabajador creada en estado invitado.' });
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo crear la ficha.' });
    }
    setBusy(false);
  };

  const handleReview = async (membershipId: string, decision: 'approve' | 'reject') => {
    setBusy(true);
    setFeedback(null);
    const res = await reviewMembershipRequest(membershipId, decision);
    if (res.ok) {
      setFeedback({
        ok: true,
        message: decision === 'approve' ? 'Solicitud aprobada y membresía activada.' : 'Solicitud rechazada.',
      });
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'Operación denegada.' });
    }
    setBusy(false);
  };

  const handleRoleChange = async (membershipId: string, roleKey: SaasRoleKey) => {
    setBusy(true);
    setFeedback(null);
    const res = await updateMemberRole(membershipId, roleKey);
    if (res.ok) {
      setFeedback({ ok: true, message: 'Rol actualizado y auditado.' });
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo cambiar el rol.' });
    }
    setBusy(false);
  };

  const handleStatusChange = async (
    membershipId: string,
    status: 'active' | 'suspended' | 'revoked'
  ) => {
    setBusy(true);
    setFeedback(null);
    const res = await setMembershipStatus(membershipId, status);
    if (res.ok) {
      setFeedback({ ok: true, message: 'Estado de membresía actualizado.' });
      await loadCompanyDetails();
    } else {
      setFeedback({ ok: false, message: res.error ?? 'No se pudo actualizar el estado.' });
    }
    setBusy(false);
  };

  return (
    <section className="bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#EEF0F3]">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#F28C28]" />
            <h2 className="text-sm font-semibold text-[#17191C]">
              Fundamentos SaaS multiempresa (Supabase)
            </h2>
          </div>
          <p className="text-xs text-[#6B7280] mt-1">
            Identidad, empresas, membresías, permisos y auditoría reales. Los datos comerciales del panel siguen en <span className="font-mono text-[11px]">localStorage</span> hasta la migración.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void auth.refreshSaasContext()}
          disabled={auth.saasLoading || busy}
          className={secondaryBtnCls}
        >
          {auth.saasLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          Actualizar
        </button>
      </div>

      {auth.saasSchemaReady === false ? (
        <div className="bg-[#FFF8F1] border border-[#F6D5B0] rounded-xl p-4 text-xs text-[#92400E] leading-relaxed">
          {auth.saasMessage}
        </div>
      ) : (
        <div className="space-y-6">
          {feedback && (
            <p
              className={`text-xs px-3.5 py-2.5 rounded-lg border ${
                feedback.ok
                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                  : 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
              }`}
            >
              {feedback.message}
            </p>
          )}

          {/* Row 1: Personal profile + Companies */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form
              onSubmit={handleSaveProfile}
              className="border border-[#EEF0F3] rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#17191C]">Mi perfil global</h3>
                <span className="text-[11px] font-mono text-[#8A9099] truncate max-w-[180px]">
                  {auth.user.email}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls} htmlFor="saas-full-name">Nombre completo</label>
                  <input
                    id="saas-full-name"
                    className={inputCls}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="saas-phone">Teléfono</label>
                  <input
                    id="saas-phone"
                    className={`${inputCls} font-mono`}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={busy} className={secondaryBtnCls}>
                  Guardar perfil
                </button>
              </div>
            </form>

            <div className="border border-[#EEF0F3] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#17191C] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#6B7280]" />
                  Empresas vinculadas ({auth.companies.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateCompany((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#17191C] hover:text-[#F28C28] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nueva empresa
                </button>
              </div>

              {showCreateCompany && (
                <form onSubmit={handleCreateCompany} className="bg-[#F7F8FA] rounded-lg p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Nombre comercial"
                      className={inputCls}
                      value={newCompanyName}
                      onChange={(e) => setNewCompanyName(e.target.value)}
                    />
                    <input
                      placeholder="CIF / NIF"
                      className={`${inputCls} font-mono`}
                      value={newCompanyTaxId}
                      onChange={(e) => setNewCompanyTaxId(e.target.value)}
                    />
                    <input
                      placeholder="Ciudad"
                      className={inputCls}
                      value={newCompanyCity}
                      onChange={(e) => setNewCompanyCity(e.target.value)}
                    />
                    <input
                      placeholder="Sede (ej. Sede Madrid)"
                      className={inputCls}
                      value={newCompanyBranch}
                      onChange={(e) => setNewCompanyBranch(e.target.value)}
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateCompany(false)}
                      className={secondaryBtnCls}
                    >
                      Cancelar
                    </button>
                    <button type="submit" disabled={busy} className={primaryBtnCls}>
                      Crear como Owner
                    </button>
                  </div>
                </form>
              )}

              {auth.companies.length === 0 ? (
                <p className="text-xs text-[#6B7280]">
                  Todavía no tienes ninguna empresa activa en Supabase. Crea una nueva o envía una solicitud con código de empresa.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {auth.companies.map((c) => {
                    const isActive = c.id === auth.activeCompany?.id;
                    const mem = auth.memberships.find((m) => m.companyId === c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const res = await auth.selectActiveCompany(c.id);
                          if (!res.ok && res.error) setFeedback({ ok: false, message: res.error });
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left cursor-pointer ${
                          isActive
                            ? 'border-[#17191C] bg-[#F7F8FA]'
                            : 'border-[#EEF0F3] hover:border-[#D1D5DB]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#17191C] truncate">{c.name}</div>
                          <div className="text-[11px] text-[#8A9099]">
                            {c.branchLabel || c.city || 'Empresa'} ·{' '}
                            {mem ? ROLE_LABELS[mem.roleKey] : 'Miembro'}
                          </div>
                        </div>
                        {isActive && <Check className="w-3.5 h-3.5 text-[#F28C28] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Pending worker join request form */}
              <form onSubmit={handleJoinByCode} className="pt-2 border-t border-[#EEF0F3] flex gap-2">
                <input
                  placeholder="Código de empresa (FRG-XXXXXXXX-...)"
                  className={`${inputCls} font-mono text-xs`}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                />
                <button type="submit" disabled={busy || !joinCodeInput.trim()} className={secondaryBtnCls}>
                  Solicitar
                </button>
              </form>
            </div>
          </div>

          {/* Row 2: Active role & permissions + Join code management */}
          {auth.activeCompany && auth.activeRole && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2 border-t border-[#EEF0F3]">
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#17191C]">
                  Rol activo en {auth.activeCompany.name}
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  <span className="font-semibold text-[#17191C]">
                    {ROLE_LABELS[auth.activeRole]}
                  </span>
                  <span className="text-[#8A9099]">
                    {auth.effectivePermissions.length} permisos activos calculados en PostgreSQL
                  </span>
                </div>
                {billingInfo && (
                  <p className="text-[11px] text-[#6B7280] leading-relaxed">
                    Plan: <span className="font-mono">{billingInfo.planCode}</span> · Estado:{' '}
                    <span className="font-mono">{billingInfo.subscriptionStatus}</span>
                  </p>
                )}
              </div>

              {auth.hasPermission('invitations.manage') && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#17191C] flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#6B7280]" />
                      Código de vinculación de trabajadores
                    </h3>
                    <StatusText
                      label={joinCodeStatus?.enabled ? 'Activo' : 'Desactivado'}
                      tone={joinCodeStatus?.enabled ? 'positive' : 'neutral'}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={handleRotateCode} className={secondaryBtnCls}>
                      Generar / regenerar
                    </button>
                    {joinCodeStatus?.enabled && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRevokeCode}
                        className="px-3 py-1.5 text-xs font-medium text-[#B91C1C] border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        Revocar código
                      </button>
                    )}
                  </div>
                  {generatedJoinCode && (
                    <div className="bg-[#17191C] text-white rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2">
                      <span className="font-mono tracking-wider break-all">{generatedJoinCode.code}</span>
                      <span className="text-[10px] text-[#9CA3AF] shrink-0">
                        Solo se muestra una vez
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Row 3: Members management */}
          {auth.activeCompany &&
            (auth.hasPermission('team.read_all') || auth.hasPermission('team.read_assigned')) && (
            <div className="space-y-3 pt-4 border-t border-[#EEF0F3]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#17191C]">
                  Miembros y solicitudes ({members.length})
                </h3>
                {auth.hasPermission('team.manage') && (
                  <form onSubmit={handleCreateDraft} className="flex flex-wrap items-center gap-2">
                    <input
                      required
                      placeholder="Nombre trabajador"
                      className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-white"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                    />
                    <input
                      type="email"
                      placeholder="Correo (opcional)"
                      className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-white"
                      value={draftEmail}
                      onChange={(e) => setDraftEmail(e.target.value)}
                    />
                    <select
                      className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-white"
                      value={draftRole}
                      onChange={(e) => setDraftRole(e.target.value as Exclude<SaasRoleKey, 'owner'>)}
                    >
                      <option value="employee">Trabajador</option>
                      <option value="manager">Encargado</option>
                      {auth.activeRole === 'owner' && <option value="admin">Administrador</option>}
                    </select>
                    <button type="submit" disabled={busy} className={secondaryBtnCls}>
                      <UserPlus className="w-3.5 h-3.5" />
                      Crear ficha
                    </button>
                  </form>
                )}
              </div>

              <div className="overflow-x-auto border border-[#EEF0F3] rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-[#F7F8FA] text-[#6B7280]">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Miembro</th>
                      <th className="text-left font-medium px-3 py-2">Rol</th>
                      <th className="text-left font-medium px-3 py-2">Estado</th>
                      <th className="text-right font-medium px-3 py-2">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F3]">
                    {members.map((m) => {
                      const canManage =
                        auth.activeRole !== null &&
                        m.userId !== auth.user?.id &&
                        canActorManageTargetRole(auth.activeRole, m.roleKey);
                      return (
                        <tr key={m.id}>
                          <td className="px-3 py-2">
                            <div className="font-medium text-[#17191C]">{m.displayName}</div>
                            <div className="text-[11px] text-[#8A9099]">{m.email || 'Sin vincular'}</div>
                          </td>
                          <td className="px-3 py-2">
                            {canManage && auth.hasPermission('team.roles.manage') ? (
                              <select
                                className="px-2 py-1 border border-[#E6E8EC] rounded-md bg-white text-xs"
                                value={m.roleKey}
                                onChange={(e) =>
                                  void handleRoleChange(m.id, e.target.value as SaasRoleKey)
                                }
                              >
                                <option value="employee">Trabajador</option>
                                <option value="manager">Encargado</option>
                                {auth.activeRole === 'owner' && (
                                  <>
                                    <option value="admin">Administrador</option>
                                    <option value="owner">Propietario</option>
                                  </>
                                )}
                              </select>
                            ) : (
                              <span>{ROLE_LABELS[m.roleKey]}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <StatusText
                              label={MEMBERSHIP_STATUS_LABELS[m.membershipStatus]}
                              tone={
                                m.membershipStatus === 'active'
                                  ? 'positive'
                                  : m.membershipStatus === 'pending'
                                    ? 'warning'
                                    : 'neutral'
                              }
                            />
                          </td>
                          <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                            {canManage &&
                              m.membershipStatus === 'pending' &&
                              (!m.requestedViaCode || auth.activeRole === 'owner') && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleReview(m.id, 'approve')}
                                  className="inline-flex items-center gap-1 text-[#15803D] hover:underline cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Aprobar
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleReview(m.id, 'reject')}
                                  className="inline-flex items-center gap-1 text-[#B91C1C] hover:underline cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Rechazar
                                </button>
                              </>
                            )}
                            {canManage && m.membershipStatus === 'active' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleStatusChange(m.id, 'suspended')}
                                className="text-[#B45309] hover:underline cursor-pointer"
                              >
                                Suspender
                              </button>
                            )}
                            {canManage && m.membershipStatus === 'suspended' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleStatusChange(m.id, 'active')}
                                className="text-[#15803D] hover:underline cursor-pointer"
                              >
                                Reactivar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Row 4: Audit logs */}
          {auth.activeCompany && auth.hasPermission('audit.read') && auditLogs.length > 0 && (
            <div className="space-y-2.5 pt-4 border-t border-[#EEF0F3]">
              <h3 className="text-xs font-semibold text-[#17191C]">
                Auditoría reciente ({auditLogs.length})
              </h3>
              <ul className="divide-y divide-[#EEF0F3] border border-[#EEF0F3] rounded-xl text-xs">
                {auditLogs.slice(0, 8).map((log) => (
                  <li key={log.id} className="px-3 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-medium text-[#17191C]">
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </span>
                      <span className="text-[#8A9099] ml-2">
                        {log.actorRoleKey ? ROLE_LABELS[log.actorRoleKey as SaasRoleKey] ?? log.actorRoleKey : 'Sistema'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-[#8A9099] whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('es-ES')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
