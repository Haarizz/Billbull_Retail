import React from 'react';

// Compact facts about the selected vendor for the LPO / GRN / Purchase Invoice editor
// headers. Reads the vendor record from getVendors() (VendorListResponse) and tolerates the
// older field names some callers still pass. Only facts the vendor actually has are shown:
// no placeholders, so an empty field never looks like real data.
const pick = (...values) => values.find((v) => v !== undefined && v !== null && String(v).trim() !== '');

const vendorQuickFacts =(vendor, { include = ['terms', 'currency', 'phone', 'rating'] } = {}) => {
  if (!vendor) return [];
  const creditDays = Number(vendor.creditDays) > 0 ? `Net ${vendor.creditDays}` : null;
  const rating = Number(vendor.rating) > 0 ? Math.max(1, Math.min(5, Math.round(Number(vendor.rating)))) : null;
  const all = {
    code: ['Code', pick(vendor.code, vendor.vendorCode)],
    contact: ['Contact', pick(vendor.contactPerson, vendor.contact)],
    terms: ['Payment Terms', pick(vendor.payTerms, vendor.paymentTerms, creditDays)],
    currency: ['Currency', pick(vendor.currency)],
    phone: ['Phone', pick(vendor.mobile, vendor.primaryPhone, vendor.phone, vendor.telephone)],
    email: ['Email', pick(vendor.email)],
    trn: ['TRN', pick(vendor.taxId, vendor.taxNumber, vendor.trn)],
    rating: ['Rating', rating
      ? <span className="text-[#F5C742]" title={`${rating} / 5`}>{'★'.repeat(rating)}{'☆'.repeat(5 - rating)}</span>
      : null],
  };
  return include.map((key) => all[key]).filter((fact) => fact && fact[1]);
};

const VendorQuickFacts = ({ vendor, include, className = '' }) => {
  const facts = vendorQuickFacts(vendor, { include });
  if (!facts.length) return null;
  return (
    <dl className={`grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs ${className}`}>
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-slate-400">{label}</dt>
          <dd className="font-medium text-slate-800 truncate" title={typeof value === 'string' ? value : undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  );
};

export default VendorQuickFacts;
