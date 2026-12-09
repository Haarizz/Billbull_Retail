package com.billbull.backend.purchase.grn;

import java.time.LocalDate;
import java.util.List;

public record GrnSaveRequest(
        LocalDate date,
        Long vendorId,
        String vendor,
        String lpo,
        Long warehouseId,
        Long zoneId,
        Long locatorId,
        Long binId,
        Long branchId,
        String branchName,
        String branchCode,
        String grnType,
        Integer packages,
        String receivedBy,
        String checkedBy,
        List<GrnItemRequest> items,
        // Receiving/logistics references; null (older clients) leaves the stored values alone.
        GrnLogistics logistics) {
}
