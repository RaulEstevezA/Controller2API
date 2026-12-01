using Shop.Entities;

namespace Shop.Api;

public static class OrderMappings
{
    public static Order ToOrder(this CreateOrderRequest source)
    {
        ArgumentNullException.ThrowIfNull(source);
        return new Order { CustomerId = source.CustomerId, Number = source.Number };
    }

    public static OrderResponse ToOrderResponse(this Order source)
    {
        ArgumentNullException.ThrowIfNull(source);
        return new OrderResponse { Id = source.Id, Number = source.Number, Total = source.Total, Status = "open" };
    }
}
