# Partition part order

Set `partOrder: 'west-to-east'` on `seedPartition` to order each region's disconnected polygon parts by the smallest x of its exterior, breaking ties by y and then by the existing order. This changes part order only. Combine it with `ringStart: 'lowest-left'` when ring starts must also be canonical. The default, `partOrder: 'input'`, keeps the existing walk order.
