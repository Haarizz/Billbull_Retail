import React, { useState } from 'react';
import { ShieldCheck, Ban, RotateCcw, KeyRound, AlertCircle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../../Purchase/components/approvalWorkflowParts';
import { describeAuthorizationReason } from '../../components/SalesDocumentLifecycle';

// The Sales Return preview's workflow steps, confirmed through the same dialog the quotation
// and purchase previews use. Approval can also need supervisor credentials: the backend decides
// (403 when sign-off is required), so the fields appear up front when the return carries a
// policy hint, and otherwise only after the server has asked for them.

export const RETURN_DIALOGS = {
    approve: {
        title: 'Approve & post', confirm: 'Approve & post', tone: 'emerald', Icon: ShieldCheck, remarks: 'optional', arrow: true,
        body: 'Restocks the returned items, posts the credit note to the ledger and settles the refund. An approved return can only be undone by a reversal.',
        placeholder: 'e.g. Items inspected, packaging intact',
    },
    cancel: {
        title: 'Cancel return', confirm: 'Cancel return', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Abandons this draft. Nothing has been posted, so nothing is unwound. It can be reopened later.',
        placeholder: 'e.g. Raised against the wrong invoice',
    },
    reopen: {
        title: 'Reopen return', confirm: 'Reopen as draft', tone: 'amber', Icon: RotateCcw, remarks: 'none',
        body: 'Brings this cancelled return back to draft so it can be corrected and approved. The cancellation stays in its history.',
    },
};

const inputCls = 'mt-1 w-full h-8 rounded-md border border-slate-300 px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#F5C742] focus:border-[#F5C742]';

/**
 * kind: 'approve' | 'cancel' | 'reopen' | null.
 * authNeeded: show the supervisor fields (policy hint, or the server answered 403).
 * onConfirm({ remarks, supervisorUsername, supervisorPassword }).
 *
 * Rendered only while open (the caller mounts it per step), so typed credentials never
 * survive into the next prompt.
 */
export default function SalesReturnWorkflowDialog({ kind, salesReturn, busy, authNeeded, error, onCancel, onConfirm }) {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const config = kind ? RETURN_DIALOGS[kind] : null;
    if (!config) return null;

    const showAuth = kind === 'approve' && authNeeded;
    const missingCreds = showAuth && (!username.trim() || !password);

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={salesReturn?.returnNumber}
            busy={busy}
            blocked={missingCreds}
            onCancel={onCancel}
            onConfirm={(remarks) => onConfirm({
                remarks,
                supervisorUsername: showAuth ? username.trim() : undefined,
                supervisorPassword: showAuth ? password : undefined,
            })}
        >
            {(showAuth || error) && (
                <div className="space-y-3">
                    {error && (
                        <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                            <AlertCircle size={13} className="mt-px shrink-0" /> {error}
                        </p>
                    )}
                    {showAuth && (
                        <div className="rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] p-3">
                            <p className="text-xs font-bold text-[#8A6200] flex items-center gap-1.5">
                                <KeyRound size={13} /> Supervisor sign-off
                            </p>
                            <p className="text-[11px] text-slate-600 mt-0.5">
                                {salesReturn?.authorizationReason
                                    ? `Required because ${describeAuthorizationReason(salesReturn.authorizationReason)}.`
                                    : 'Policy requires a supervisor to sign off this return.'}
                            </p>
                            <div className="grid grid-cols-2 gap-2 mt-2">
                                <label className="text-[11px] font-semibold text-slate-700">Supervisor
                                    <input className={inputCls} value={username} autoComplete="off"
                                        onChange={(e) => setUsername(e.target.value)} disabled={busy} />
                                </label>
                                <label className="text-[11px] font-semibold text-slate-700">Password
                                    <input className={inputCls} type="password" value={password} autoComplete="new-password"
                                        onChange={(e) => setPassword(e.target.value)} disabled={busy} />
                                </label>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </WorkflowDecisionDialog>
    );
}
