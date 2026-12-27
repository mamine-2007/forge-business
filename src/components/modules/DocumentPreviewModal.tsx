import React from 'react';
import { Printer } from 'lucide-react';
import type { Client, CompanyProfile, Estimate, Invoice } from '../../types/forge';
import {
  calculateDocumentTotals,
  calculateInvoicePaidAmount,
  calculateLineSubtotal,
  formatCurrency,
  formatDate,
} from '../../utils/calculations';
import { ForgeLogo, Modal, primaryBtnCls, secondaryBtnCls } from '../ui/ForgePrimitives';

interface DocumentPreviewModalProps {
  open: boolean;
  onClose: () => void;
  company: CompanyProfile;
  client?: Client;
  type: 'estimate' | 'invoice';
  doc: Estimate | Invoice | null;
}

export function DocumentPreviewModal({
  open,
  onClose,
  company,
  client,
  type,
  doc,
}: DocumentPreviewModalProps) {
  if (!doc) return null;

  const totals = calculateDocumentTotals(doc.items);
  const isInvoice = type === 'invoice';
  const invoiceDoc = isInvoice ? (doc as Invoice) : null;
  const estimateDoc = !isInvoice ? (doc as Estimate) : null;
  const paid = invoiceDoc ? calculateInvoicePaidAmount(invoiceDoc) : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${isInvoice ? 'Factura' : 'Presupuesto'} ${doc.number}`}
      subtitle="Vista previa imprimible / exportación a PDF"
      maxWidth="max-w-4xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryBtnCls}>
            Cerrar
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className={primaryBtnCls}
          >
            <Printer className="w-3.5 h-3.5 text-[#F28C28]" />
            Imprimir / Guardar PDF
          </button>
        </>
      }
    >
      <div className="print-area bg-white border border-[#E5E7EB] rounded-lg p-6 sm:p-8 text-[#17191C]">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-6 pb-6 border-b border-[#E5E7EB]">
          <div>
            <ForgeLogo theme="light" />
            <div className="mt-4 text-xs text-[#4B5563] space-y-0.5 leading-relaxed">
              <div className="font-semibold text-[#17191C]">{company.legalName}</div>
              <div>CIF: {company.taxId}</div>
              <div>{company.address}</div>
              <div>{company.city}</div>
              <div>{company.phone} · {company.email}</div>
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-xs font-medium text-[#8A9099] tracking-wide">
              {isInvoice ? 'FACTURA (DEMO)' : 'PRESUPUESTO'}
            </div>
            <div className="text-xl font-semibold font-mono tabular-nums mt-1">{doc.number}</div>
            <div className="mt-3 text-xs text-[#4B5563] space-y-1">
              <div>
                <span className="text-[#8A9099]">Fecha emisión: </span>
                <span className="font-mono tabular-nums">{formatDate(doc.issueDate)}</span>
              </div>
              <div>
                <span className="text-[#8A9099]">{isInvoice ? 'Vencimiento: ' : 'Válido hasta: '}</span>
                <span className="font-mono tabular-nums">
                  {formatDate(isInvoice ? invoiceDoc!.dueDate : estimateDoc!.validUntil)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Client Info */}
        <div className="py-5 border-b border-[#E5E7EB] grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] font-medium text-[#8A9099] mb-1">Cliente</div>
            <div className="text-sm font-semibold text-[#17191C]">{client?.name ?? 'Cliente'}</div>
            {client && (
              <div className="text-xs text-[#4B5563] mt-1 space-y-0.5">
                <div>NIF/CIF: {client.taxId}</div>
                <div>{client.address}, {client.city}</div>
                <div>{client.email} · {client.phone}</div>
              </div>
            )}
          </div>
          {estimateDoc?.title && (
            <div className="sm:text-right">
              <div className="text-[11px] font-medium text-[#8A9099] mb-1">Referencia</div>
              <div className="text-sm font-medium text-[#17191C]">{estimateDoc.title}</div>
              {estimateDoc.description && (
                <p className="text-xs text-[#6B7280] mt-1">{estimateDoc.description}</p>
              )}
            </div>
          )}
        </div>

        {/* Lines */}
        <div className="py-5 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] text-[11px] font-medium text-[#6B7280]">
                <th className="py-2 pr-3">Concepto</th>
                <th className="py-2 px-2 text-right">Cant.</th>
                <th className="py-2 px-2 text-right">Precio ud.</th>
                <th className="py-2 px-2 text-right">Dto.</th>
                <th className="py-2 px-2 text-right">IVA</th>
                <th className="py-2 pl-2 text-right">Importe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6] text-xs">
              {doc.items.map((item) => {
                const line = calculateLineSubtotal(item);
                return (
                  <tr key={item.id}>
                    <td className="py-3 pr-3 text-[#17191C]">{item.description}</td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(item.unitPrice)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.discountPct > 0 ? `${item.discountPct}%` : '—'}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.vatRate}%
                    </td>
                    <td className="py-3 pl-2 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                      {formatCurrency(line.net)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="pt-4 border-t border-[#E5E7EB] flex flex-col sm:flex-row sm:justify-between gap-6">
          <div className="text-xs text-[#6B7280] max-w-sm space-y-2">
            {doc.notes && (
              <div>
                <div className="font-medium text-[#17191C] mb-0.5">Observaciones</div>
                <p>{doc.notes}</p>
              </div>
            )}
            {isInvoice && (
              <div>
                <div className="font-medium text-[#17191C] mb-0.5">Datos bancarios</div>
                <p className="font-mono tabular-nums">{company.iban}</p>
              </div>
            )}
          </div>

          <div className="w-full sm:w-72 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Subtotal</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.subtotalBeforeDiscount)}</span>
            </div>
            {totals.totalDiscount > 0 && (
              <div className="flex justify-between text-[#B45309]">
                <span>Descuentos</span>
                <span className="font-mono tabular-nums">-{formatCurrency(totals.totalDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Base imponible</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.taxableBase)}</span>
            </div>
            {totals.vatBreakdown.map((v) => (
              <div key={v.rate} className="flex justify-between text-[#6B7280]">
                <span>IVA {v.rate}% s/{formatCurrency(v.base)}</span>
                <span className="font-mono tabular-nums">{formatCurrency(v.vat)}</span>
              </div>
            ))}
            <div className="pt-2 mt-2 border-t border-[#17191C] flex justify-between text-sm font-semibold text-[#17191C]">
              <span>Total</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.total)}</span>
            </div>
            {isInvoice && paid > 0 && (
              <>
                <div className="flex justify-between text-[#15803D] pt-1">
                  <span>Cobrado</span>
                  <span className="font-mono tabular-nums">-{formatCurrency(paid)}</span>
                </div>
                <div className="flex justify-between font-semibold text-[#17191C]">
                  <span>Pendiente</span>
                  <span className="font-mono tabular-nums">{formatCurrency(Math.max(0, totals.total - paid))}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer legal notice */}
        <div className="mt-8 pt-4 border-t border-[#F0F2F4] text-[11px] text-[#8A9099] leading-relaxed">
          {isInvoice
            ? 'Documento generado en entorno de demostración FORGE. No constituye factura legalmente homologada ni cumple con VeriFactu sin validación fiscal adicional.'
            : 'Presupuesto generado en FORGE. Los importes están sujetos a las condiciones técnicas indicadas y validez señalada.'}
        </div>
      </div>
    </Modal>
  );
}
