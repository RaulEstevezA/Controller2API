using Shop.Api;
using Shop.Entities;
using Shop.Services;

namespace Shop.Controllers;

/// <summary>Entry point of the operations on Order: takes what the caller gives, calls IOrderService and returns its result. It has nothing of HTTP.</summary>
public class OrderController
{
    private readonly IOrderService _orderService;

    public OrderController(IOrderService orderService)
    {
        _orderService = orderService;
    }

    /// <summary>The order with this key; NotFoundException when there is none. Calls IOrderService.FindByIdAsync.</summary>
    public async Task<OrderResponse> GetAsync(Guid id)
    {
        var found = await _orderService.FindByIdAsync(id) ?? throw new NotFoundException("Order", id);
        return OrderMappings.ToOrderResponse(found);
    }

    /// <summary>A page of the orders. Calls IOrderService.ListAsync.</summary>
    public async Task<List<OrderResponse>> ListAsync(int offset, int limit)
    {
        return (await _orderService.ListAsync(offset, limit)).Select(OrderMappings.ToOrderResponse).ToList();
    }

    /// <summary>The orders with this customer id. Calls IOrderService.ListByCustomerIdAsync.</summary>
    public async Task<List<OrderResponse>> ListByCustomerIdAsync(Guid customerId)
    {
        return (await _orderService.ListByCustomerIdAsync(customerId)).Select(OrderMappings.ToOrderResponse).ToList();
    }

    /// <summary>Creates an order. Calls IOrderService.Create.</summary>
    public OrderResponse Create(CreateOrderRequest request)
    {
        return OrderMappings.ToOrderResponse(_orderService.Create(OrderMappings.ToOrder(request)));
    }

    /// <summary>An operation of its own of the order. Calls IOrderService.CancelAsync.</summary>
    public async Task CancelAsync(Guid id)
    {
        await _orderService.CancelAsync(id);
    }
}
