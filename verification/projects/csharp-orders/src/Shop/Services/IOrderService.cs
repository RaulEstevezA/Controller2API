using Shop.Entities;

namespace Shop.Services;

/// <summary>What the shop does with its orders.</summary>
public interface IOrderService
{
    Task<Order?> FindByIdAsync(Guid id);
    Task<IReadOnlyList<Order>> ListAsync(int offset, int limit);
    Task<IReadOnlyList<Order>> ListByCustomerIdAsync(Guid customerId);
    Order Create(Order order);
    Task CancelAsync(Guid id);
}
