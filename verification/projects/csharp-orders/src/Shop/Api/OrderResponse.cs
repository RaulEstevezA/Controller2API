namespace Shop.Api;

public class OrderResponse
{
    public Guid Id { get; init; }
    public string Number { get; init; } = "";
    public decimal Total { get; init; }
    public string Status { get; init; } = "";
}
