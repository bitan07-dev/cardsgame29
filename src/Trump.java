public class Trump extends Card {
    private boolean reverse;
    boolean hidden;
    Trump(char suite, boolean reverse) {
        super(suite);
        this.reverse = reverse;
        this.hidden = true;
    }
}
