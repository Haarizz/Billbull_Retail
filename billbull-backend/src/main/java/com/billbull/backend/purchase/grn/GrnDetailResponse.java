package com.billbull.backend.purchase.grn;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public record GrnDetailResponse(
        Long id,
        String grnNo,
        LocalDate date,
        Long vendorId,
        String vendor,
        String docRef,
        String status,
        String qcStatus,
        boolean posted,
        Long warehouseId,
        String warehouseName,
        Long zoneId,
        String zoneName,
        Long locatorId,
        String locatorName,
        Long binId,
        String binName,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal grandTotal,
        Integer packageCount,
        String receivedBy,
        String checkedBy,
        List<GrnItemResponse> items,
        Long branchId,
        String branchName,
        String branchCode,
        // Effective LocationControlMode of the GRN warehouse.
        String locationControl,
        // ---- Transaction Preview: source, audit and QC approval workflow ----
        String sourceType,
        Long lpoId,
        String lpoNumber,
        String createdBy,
        java.time.LocalDateTime createdAt,
        java.time.LocalDateTime updatedAt,
        java.time.LocalDateTime qcSubmittedAt,
        String qcSubmittedBy,
        java.time.LocalDateTime qcDecidedAt,
        String qcDecidedBy,
        String qcRemarks,
        Boolean qcRejected,
        java.time.LocalDateTime postedAt,
        String postedBy,
        // Non-reversed purchase invoices raised from this GRN.
        List<LinkedInvoice> invoices,
        // Receiving/logistics references (V168).
        GrnLogistics logistics) {

    public record LinkedInvoice(Long id, String invoiceNumber, String status) {
    }
}
