namespace Shop.Entities;

/// <summary>An order of the shop.</summary>
public class Order
{
    public Guid Id { get; set; }
    public Guid CustomerId { get; set; }
    public string Number { get; set; } = "";
    public decimal Total { get; set; }
}
